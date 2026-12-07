import mongoose from "mongoose";
import {
  INVOICE_PARTIAL_INDEX_NAME,
  normalizeInvoiceNumber,
} from "./invoiceNumberHelper.js";

/**
 * Inspects and (unless dryRun=true) migrates the `invoices.invoiceNumber` index
 * from an unconditional global unique index to a partial unique index scoped
 * strictly to active (`isDeleted: false`) invoices.
 *
 * - Idempotent: safe to execute multiple times.
 * - Preserves all `isDeleted: true` soft-deleted documents untouched.
 * - Normalizes missing/null `isDeleted` fields to `false` so active-record
 *   semantics match `partialFilterExpression: { isDeleted: false }`.
 * - Verifies the resulting index before returning.
 */
export async function migrateInvoicePartialUniqueIndex(
  dbInstance,
  { dryRun = false } = {}
) {
  const db = dbInstance || mongoose.connection.db;
  if (!db) {
    throw new Error("No database connection available for invoice index migration.");
  }

  let invoicesColExists = true;
  let beforeIndexes = [];
  try {
    beforeIndexes = await db.collection("invoices").indexes();
  } catch (nsErr) {
    if (nsErr.code === 26 || nsErr.codeName === "NamespaceNotFound") {
      invoicesColExists = false;
      if (!dryRun) {
        await db.createCollection("invoices");
        beforeIndexes = await db.collection("invoices").indexes();
        invoicesColExists = true;
      }
    } else {
      throw nsErr;
    }
  }

  const col = db.collection("invoices");
  const missingOrNullFilter = {
    $or: [{ isDeleted: { $exists: false } }, { isDeleted: null }],
  };

  const inspection = invoicesColExists
    ? {
        totalInvoices: await col.countDocuments({}),
        activeInvoices: await col.countDocuments({ isDeleted: false }),
        softDeletedInvoices: await col.countDocuments({ isDeleted: true }),
        missingOrNullIsDeleted: await col.countDocuments(missingOrNullFilter),
      }
    : {
        totalInvoices: 0,
        activeInvoices: 0,
        softDeletedInvoices: 0,
        missingOrNullIsDeleted: 0,
      };

  // Check for duplicate invoice numbers among active/non-deleted records before migrating
  const activeDuplicates = [];
  if (invoicesColExists) {
    const activeDocs = await col
      .find({ isDeleted: { $ne: true } }, { projection: { invoiceNumber: 1 } })
      .toArray();
    const seenExact = new Map();
    for (const doc of activeDocs) {
      const exact = String(doc.invoiceNumber ?? "").trim();
      const norm = normalizeInvoiceNumber(doc.invoiceNumber);
      if (seenExact.has(exact)) {
        activeDuplicates.push({ type: "exact", invoiceNumber: exact, ids: [seenExact.get(exact), String(doc._id)] });
      } else {
        seenExact.set(exact, String(doc._id));
      }
      if (!norm) {
        activeDuplicates.push({ type: "empty", invoiceNumber: doc.invoiceNumber, ids: [String(doc._id)] });
      }
    }
  }

  if (activeDuplicates.length > 0) {
    throw new Error(
      `Cannot migrate invoice index: found ${activeDuplicates.length} active duplicate/invalid invoiceNumber record(s): ${JSON.stringify(activeDuplicates.slice(0, 5))}`
    );
  }

  const legacyGlobalIndexes = beforeIndexes.filter(
    (idx) =>
      idx.key?.invoiceNumber === 1 &&
      Object.keys(idx.key).length === 1 &&
      idx.unique === true &&
      !idx.partialFilterExpression
  );

  const existingPartialIndexes = beforeIndexes.filter(
    (idx) =>
      idx.key?.invoiceNumber === 1 &&
      Object.keys(idx.key).length === 1 &&
      idx.unique === true &&
      idx.partialFilterExpression?.isDeleted === false
  );

  const mismatchedPartialIndexes = beforeIndexes.filter(
    (idx) =>
      idx.key?.invoiceNumber === 1 &&
      Object.keys(idx.key).length === 1 &&
      idx.partialFilterExpression &&
      idx.partialFilterExpression.isDeleted !== false
  );

  const exactTargetExists = existingPartialIndexes.some(
    (idx) => idx.name === INVOICE_PARTIAL_INDEX_NAME
  );

  const actions = [];
  if (inspection.missingOrNullIsDeleted > 0) {
    actions.push(
      `Normalize ${inspection.missingOrNullIsDeleted} invoice(s) with missing/null isDeleted -> false`
    );
  }
  for (const idx of legacyGlobalIndexes) {
    actions.push(`Drop legacy global unique index '${idx.name}'`);
  }
  for (const idx of mismatchedPartialIndexes) {
    actions.push(`Drop mismatched partial index '${idx.name}'`);
  }
  if (!exactTargetExists) {
    actions.push(
      `Create partial unique index '${INVOICE_PARTIAL_INDEX_NAME}' ({ invoiceNumber: 1 }, unique: true, partialFilterExpression: { isDeleted: false })`
    );
  }

  if (dryRun) {
    return {
      dryRun: true,
      inspection,
      beforeIndexes,
      afterIndexes: beforeIndexes,
      plannedActions: actions,
      alreadyMigrated:
        actions.length === 0 && exactTargetExists && legacyGlobalIndexes.length === 0,
      verified: exactTargetExists && legacyGlobalIndexes.length === 0,
    };
  }

  // 1. Normalize missing/null isDeleted -> false (strictly preserving isDeleted: true records)
  let normalizedCount = 0;
  if (inspection.missingOrNullIsDeleted > 0) {
    const updRes = await col.updateMany(missingOrNullFilter, {
      $set: { isDeleted: false },
    });
    normalizedCount = updRes.modifiedCount || 0;
  }

  // 2. Drop legacy global unique index(es) on invoiceNumber
  for (const idx of legacyGlobalIndexes) {
    await col.dropIndex(idx.name);
  }
  for (const idx of mismatchedPartialIndexes) {
    await col.dropIndex(idx.name);
  }

  // If a partial unique index with { isDeleted: false } exists under a different name, replace it with the canonical name
  for (const idx of existingPartialIndexes) {
    if (idx.name !== INVOICE_PARTIAL_INDEX_NAME) {
      await col.dropIndex(idx.name);
    }
  }

  // 3. Create canonical partial unique index if missing
  if (!exactTargetExists) {
    await col.createIndex(
      { invoiceNumber: 1 },
      {
        name: INVOICE_PARTIAL_INDEX_NAME,
        unique: true,
        partialFilterExpression: { isDeleted: false },
        background: true,
      }
    );
  }

  // 4. Verify resulting indexes
  const afterIndexes = await col.indexes();
  const remainingGlobal = afterIndexes.filter(
    (idx) =>
      idx.key?.invoiceNumber === 1 &&
      Object.keys(idx.key).length === 1 &&
      idx.unique === true &&
      !idx.partialFilterExpression
  );
  const verifiedPartial = afterIndexes.find(
    (idx) =>
      idx.name === INVOICE_PARTIAL_INDEX_NAME &&
      idx.key?.invoiceNumber === 1 &&
      idx.unique === true &&
      idx.partialFilterExpression?.isDeleted === false
  );

  if (remainingGlobal.length > 0 || !verifiedPartial) {
    throw new Error(
      `Invoice index verification failed. remainingGlobal=${remainingGlobal.length}, verifiedPartial=${!!verifiedPartial}`
    );
  }

  return {
    dryRun: false,
    inspection,
    normalizedCount,
    beforeIndexes,
    afterIndexes,
    executedActions: actions,
    alreadyMigrated: actions.length === 0,
    verified: true,
  };
}

/**
 * Rolls back `invoiceNumber_active_unique` to the legacy global `invoiceNumber_1` unique index.
 * Aborts if duplicate invoiceNumber values already exist across active + soft-deleted documents.
 */
export async function rollbackInvoicePartialUniqueIndex(
  dbInstance,
  { dryRun = false } = {}
) {
  const db = dbInstance || mongoose.connection.db;
  if (!db) {
    throw new Error("No database connection available for invoice index rollback.");
  }

  const col = db.collection("invoices");
  const beforeIndexes = await col.indexes();

  const dupAcrossAll = await col
    .aggregate([
      { $group: { _id: "$invoiceNumber", count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      { $limit: 5 },
    ])
    .toArray();

  if (dupAcrossAll.length > 0) {
    throw new Error(
      `Cannot rollback to global unique index: duplicate invoiceNumber values exist across active/soft-deleted documents: ${JSON.stringify(dupAcrossAll)}`
    );
  }

  const partialIdx = beforeIndexes.find(
    (idx) =>
      idx.key?.invoiceNumber === 1 &&
      Object.keys(idx.key).length === 1 &&
      idx.partialFilterExpression
  );
  const globalIdx = beforeIndexes.find(
    (idx) =>
      idx.key?.invoiceNumber === 1 &&
      Object.keys(idx.key).length === 1 &&
      idx.unique === true &&
      !idx.partialFilterExpression
  );

  const plannedActions = [];
  if (partialIdx) plannedActions.push(`Drop partial index '${partialIdx.name}'`);
  if (!globalIdx) plannedActions.push(`Recreate global unique index 'invoiceNumber_1'`);

  if (dryRun) {
    return { dryRun: true, beforeIndexes, afterIndexes: beforeIndexes, plannedActions };
  }

  if (partialIdx) {
    await col.dropIndex(partialIdx.name);
  }
  if (!globalIdx) {
    await col.createIndex(
      { invoiceNumber: 1 },
      { name: "invoiceNumber_1", unique: true, background: true }
    );
  }

  const afterIndexes = await col.indexes();
  const verifiedGlobal = afterIndexes.find(
    (idx) =>
      idx.name === "invoiceNumber_1" &&
      idx.key?.invoiceNumber === 1 &&
      idx.unique === true &&
      !idx.partialFilterExpression
  );
  if (!verifiedGlobal) {
    throw new Error("Rollback verification failed: global invoiceNumber_1 index not found.");
  }

  return {
    dryRun: false,
    beforeIndexes,
    afterIndexes,
    executedActions: plannedActions,
    verified: true,
  };
}

/**
 * Executes a safe, idempotent database index migration.
 * - Migrates Service indexes: drops legacy global unique index on jobNo_1.
 * - Independently enforces uniqueness on Service.documentNumber (unique, sparse).
 * - Creates a partial unique index on Service.jobNo for one-time jobs using supported operators.
 * - Creates a standard non-unique index on Service.jobNo for recurring AMC contracts.
 * - Ensures JobNumber unique indexes.
 */
export async function migrateDatabaseIndexes(dbInstance) {
  const db = dbInstance || mongoose.connection.db;
  if (!db) {
    throw new Error("No database connection available for index migration.");
  }

  const results = {
    serviceIndexesDropped: [],
    serviceIndexesCreated: [],
    jobNumberIndexesCreated: [],
    invoiceIndexMigration: null,
  };

  try {
    let serviceIndexes = [];
    try {
      serviceIndexes = await db.collection("services").indexes();
    } catch (nsErr) {
      if (nsErr.code === 26 || nsErr.codeName === "NamespaceNotFound") {
        await db.createCollection("services");
        serviceIndexes = await db.collection("services").indexes();
      } else {
        throw nsErr;
      }
    }

    // 1. Check if legacy global unique jobNo_1 exists
    const legacyJobNoIdx = serviceIndexes.find(
      (idx) => idx.name === "jobNo_1" && idx.unique === true && !idx.partialFilterExpression
    );

    if (legacyJobNoIdx) {
      console.log("Dropping legacy global unique index on services.jobNo_1...");
      await db.collection("services").dropIndex("jobNo_1");
      results.serviceIndexesDropped.push("jobNo_1 (legacy unique)");
    }

    // 2. Check documentNumber index: ensure it is unique and sparse
    const docNumIdx = serviceIndexes.find((idx) => idx.name === "documentNumber_1");
    if (docNumIdx && !docNumIdx.unique) {
      console.log("Dropping non-unique documentNumber_1 to upgrade to unique...");
      await db.collection("services").dropIndex("documentNumber_1");
      results.serviceIndexesDropped.push("documentNumber_1 (non-unique)");
    }

    try {
      await db.collection("services").createIndex(
        { documentNumber: 1 },
        { name: "documentNumber_1", unique: true, sparse: true, background: true }
      );
      results.serviceIndexesCreated.push("documentNumber_1 (unique, sparse)");
    } catch (e) {
      if (!e.message.includes("already exists")) {
        console.warn("Notice on documentNumber_1 index creation:", e.message);
      }
    }

    // 3. Partial unique index on jobNo for one-time jobs using supported MongoDB partial operators
    try {
      await db.collection("services").createIndex(
        { jobNo: 1 },
        {
          name: "jobNo_one_time_partial_unique",
          unique: true,
          partialFilterExpression: {
            frequency: "one-time",
            jobNo: { $gt: "" },
          },
          background: true,
        }
      );
      results.serviceIndexesCreated.push("jobNo_one_time_partial_unique");
    } catch (e) {
      if (!e.message.includes("already exists")) {
        console.warn("Notice on jobNo_one_time_partial_unique index creation:", e.message);
      }
    }

    // 4. General non-unique index on jobNo
    try {
      await db.collection("services").createIndex(
        { jobNo: 1 },
        { name: "jobNo_1", background: true }
      );
      results.serviceIndexesCreated.push("jobNo_1 (non-unique)");
    } catch (e) {
      if (!e.message.includes("already exists")) {
        console.warn("Notice on services jobNo_1 index creation:", e.message);
      }
    }

    // 5. JobNumber collection indexes
    try {
      await db.collection("jobnumbers").createIndex(
        { jobNo: 1 },
        { unique: true, background: true }
      );
      await db.collection("jobnumbers").createIndex(
        { prefix: 1, status: 1, isLegacy: 1, sequence: 1 },
        { background: true }
      );
      results.jobNumberIndexesCreated.push("jobNo_1 (unique)", "prefix_status_seq");
    } catch (e) {
      if (!e.message.includes("already exists")) {
        console.warn("Notice on jobnumbers index creation:", e.message);
      }
    }

    // 6. Invoice partial unique index (active invoices only: isDeleted: false)
    try {
      const invRes = await migrateInvoicePartialUniqueIndex(db, { dryRun: false });
      results.invoiceIndexMigration = {
        verified: invRes.verified,
        normalizedCount: invRes.normalizedCount,
        executedActions: invRes.executedActions,
      };
    } catch (e) {
      console.warn("Notice on invoice partial unique index migration:", e.message);
      results.invoiceIndexMigration = { verified: false, error: e.message };
    }

    console.log("Database index migration completed safely:", results);
    return results;
  } catch (error) {
    console.error("Index migration error:", error);
    throw error;
  }
}
