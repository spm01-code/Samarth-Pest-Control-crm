import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import dns from "dns";
import dotenv from "dotenv";
import mongoose from "mongoose";
import XLSX from "xlsx";

dotenv.config({ path: "./server/.env" });
if (dns.setDefaultResultOrder) dns.setDefaultResultOrder("ipv4first");

import Customer from "../model/customerModel.js";
import Invoice from "../model/invoiceModel.js";
import ImportSession from "../model/importSessionModel.js";
import DocumentSequence from "../model/documentSequenceModel.js";

import {
  migrateInvoicePartialUniqueIndex,
  rollbackInvoicePartialUniqueIndex,
} from "../utils/dbIndexMigration.js";
import {
  selectSheet,
  validateSession,
  commitSession,
} from "../controller/importController.js";
import {
  updateInvoice,
  deleteInvoice,
  updatePaymentStatus,
} from "../controller/invoiceController.js";
import {
  generateDocumentNumber,
  syncExistingDocumentSequences,
} from "../utils/documentNumberService.js";
import {
  INVOICE_PARTIAL_INDEX_NAME,
  normalizeInvoiceNumber,
} from "../utils/invoiceNumberHelper.js";

const makeRes = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(payload) {
    this.body = payload;
    return this;
  },
});

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  PASS: ${name}`);
}

const baseUri = process.env.MONGO_URI;
if (!baseUri) {
  throw new Error("MONGO_URI is required in server/.env to run isolated DB tests.");
}

// Derive an isolated ephemeral database name so production `crm_samarth` is NEVER touched
const testDbName = `crm_samarth_inv_test_${Date.now()}`;
const testUri = baseUri.replace(/\/([^/?]+)(\?|$)/, `/${testDbName}$2`);
assert.notEqual(testUri, baseUri, "Failed to derive isolated test database URI");

let tempDir = null;

async function run() {
  console.log("================================================================================");
  console.log("  INVOICE IMPORT PARTIAL UNIQUE INDEX & DUPLICATE DETECTION TEST SUITE");
  console.log(`  Isolated Test DB: ${testDbName}`);
  console.log("================================================================================\n");

  await mongoose.connect(testUri, { serverSelectionTimeoutMS: 10000 });
  const db = mongoose.connection.db;

  // Wait for Mongoose model autoIndex initialization, then reset invoices indexes
  // to simulate a pre-migration production database having legacy `invoiceNumber_1`.
  await Invoice.init();
  const col = db.collection("invoices");
  try {
    await col.dropIndex(INVOICE_PARTIAL_INDEX_NAME);
  } catch (_) {}

  try {
    const cust = await Customer.create({
      fullName: "Test Construction Pvt Ltd",
      phone: "9899999999",
      address: "Mumbai",
      customerType: "commercial",
    });

    // ------------------------------------------------------------------------
    // 1. Index Migration, Historical Preservation & Idempotency
    // ------------------------------------------------------------------------
    await col.createIndex(
      { invoiceNumber: 1 },
      { name: "invoiceNumber_1", unique: true }
    );

    const oldDeletedAt = new Date("2026-11-20T10:00:00.000Z");
    const softDeletedId1 = new mongoose.Types.ObjectId();
    const softDeletedId2 = new mongoose.Types.ObjectId();

    await col.insertMany([
      {
        _id: softDeletedId1,
        invoiceNumber: "SPM/OLD/22-23",
        invoiceType: "GST",
        customer: cust._id,
        subtotal: 1000,
        totalTax: 180,
        totalAmount: 1180,
        isDeleted: true,
        notes: "Preserve historical soft-deleted record",
        createdAt: oldDeletedAt,
        updatedAt: oldDeletedAt,
      },
      {
        _id: softDeletedId2,
        invoiceNumber: "SPM/SOFT/24-25",
        invoiceType: "GST",
        customer: cust._id,
        subtotal: 2000,
        totalTax: 360,
        totalAmount: 2360,
        isDeleted: true,
        createdAt: oldDeletedAt,
        updatedAt: oldDeletedAt,
      },
      {
        invoiceNumber: "SPM/ACTIVE/01",
        invoiceType: "GST",
        customer: cust._id,
        subtotal: 5000,
        totalTax: 900,
        totalAmount: 5900,
        isDeleted: false,
      },
      // Legacy records with missing and null isDeleted
      {
        invoiceNumber: "SPM/LEGACY/MISSING",
        invoiceType: "GST",
        customer: cust._id,
        subtotal: 1500,
        totalTax: 270,
        totalAmount: 1770,
      },
      {
        invoiceNumber: "SPM/LEGACY/NULL",
        invoiceType: "GST",
        customer: cust._id,
        subtotal: 1600,
        totalTax: 288,
        totalAmount: 1888,
        isDeleted: null,
      },
    ]);

    await test("1. Dry-run migration inspects missing/null isDeleted and does not mutate indexes", async () => {
      const dryRes = await migrateInvoicePartialUniqueIndex(db, { dryRun: true });
      assert.equal(dryRes.dryRun, true);
      assert.equal(dryRes.inspection.totalInvoices, 5);
      assert.equal(dryRes.inspection.softDeletedInvoices, 2);
      assert.equal(dryRes.inspection.missingOrNullIsDeleted, 2);
      assert.equal(dryRes.alreadyMigrated, false);
      assert.ok(dryRes.plannedActions.length >= 3);

      const idxs = await col.indexes();
      assert.ok(idxs.some((i) => i.name === "invoiceNumber_1" && i.unique && !i.partialFilterExpression));
    });

    await test("2. Live migration normalizes missing/null isDeleted, swaps index, verifies, and preserves soft-deleted docs", async () => {
      const migRes = await migrateInvoicePartialUniqueIndex(db, { dryRun: false });
      assert.equal(migRes.verified, true);
      assert.equal(migRes.normalizedCount, 2);

      const afterIdxs = await col.indexes();
      assert.equal(
        afterIdxs.some((i) => i.key?.invoiceNumber === 1 && i.unique && !i.partialFilterExpression),
        false
      );
      const partial = afterIdxs.find((i) => i.name === INVOICE_PARTIAL_INDEX_NAME);
      assert.ok(partial);
      assert.equal(partial.unique, true);
      assert.deepEqual(partial.partialFilterExpression, { isDeleted: false });

      // Historical soft-deleted records completely untouched
      const preserved1 = await col.findOne({ _id: softDeletedId1 });
      assert.equal(preserved1.isDeleted, true);
      assert.equal(preserved1.invoiceNumber, "SPM/OLD/22-23");
      assert.equal(preserved1.notes, "Preserve historical soft-deleted record");
      assert.equal(new Date(preserved1.updatedAt).toISOString(), oldDeletedAt.toISOString());

      // Legacy records normalized to false
      const legMissing = await col.findOne({ invoiceNumber: "SPM/LEGACY/MISSING" });
      const legNull = await col.findOne({ invoiceNumber: "SPM/LEGACY/NULL" });
      assert.equal(legMissing.isDeleted, false);
      assert.equal(legNull.isDeleted, false);
    });

    await test("3. Migration is idempotent on repeated execution", async () => {
      const second = await migrateInvoicePartialUniqueIndex(db, { dryRun: false });
      assert.equal(second.alreadyMigrated, true);
      assert.equal(second.executedActions.length, 0);
      assert.equal(second.verified, true);
    });

    // ------------------------------------------------------------------------
    // 2. Excel Import Preview & Commit Behavior
    // ------------------------------------------------------------------------
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "spm-inv-test-"));
    const xlsxPath = path.join(tempDir, "test_invoices.xlsx");
    const wb = XLSX.utils.book_new();
    const wsData = [
      ["Invoice Date", "Invoice No", "Party Name", "Taxable Amount", "CGST", "SGST", "Invoice Amount"],
      // Row 2: Re-import of soft-deleted invoice -> VALID
      ["2026-12-01", "SPM/OLD/22-23", "Test Construction Pvt Ltd", 1000, 90, 90, 1180],
      // Row 3: Matches active CRM invoice (case + whitespace difference) -> CRM_EXISTING duplicate
      ["2026-12-01", "  spm/active/01  ", "Test Construction Pvt Ltd", 5000, 450, 450, 5900],
      // Row 4: Brand new invoice -> VALID
      ["2026-12-02", "SPM/NEW/01", "Test Construction Pvt Ltd", 3000, 270, 270, 3540],
      // Row 5: Internal Excel repeat of Row 4 with extra spaces & lowercase -> EXCEL_INTERNAL duplicate
      ["2026-12-02", " spm/new/01 ", "Test Construction Pvt Ltd", 3000, 270, 270, 3540],
      // Row 6: Missing invoice number -> ERROR
      ["2026-12-02", "", "Test Construction Pvt Ltd", 1200, 108, 108, 1416],
    ];
    const ws = XLSX.utils.aoa_to_sheet(wsData);
    XLSX.utils.book_append_sheet(wb, ws, "ALL INVOICE");
    XLSX.writeFile(wb, xlsxPath);

    const importSessionId = "IMP-TEST-001";
    await ImportSession.create({
      importSessionId,
      originalFileName: "test_invoices.xlsx",
      filePath: xlsxPath,
      selectedSheet: "ALL INVOICE",
      expiresAt: new Date(Date.now() + 3600 * 1000),
    });

    let mappings = {};

    await test("4. selectSheet detects Invoice entity and mappings", async () => {
      const res = makeRes();
      await selectSheet({ body: { importSessionId, selectedSheet: "ALL INVOICE" } }, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.detectedEntity, "Invoice");
      mappings = res.body.defaultMappings;
    });

    let validatedRows = [];
    await test("5. validateSession excludes soft-deleted invoices and separates CRM vs Excel-internal duplicates", async () => {
      const res = makeRes();
      await validateSession(
        {
          body: {
            importSessionId,
            selectedSheet: "ALL INVOICE",
            targetEntity: "Invoice",
            mappings,
          },
        },
        res
      );
      assert.equal(res.statusCode, 200);
      const { summary, rows } = res.body;
      validatedRows = rows;

      assert.equal(summary.totalRows, 5);
      assert.equal(summary.validCount, 2); // Row 2 (soft-deleted re-import) & Row 4 (new)
      assert.equal(summary.duplicateCount, 2);
      assert.equal(summary.crmDuplicateCount, 1); // Row 3 (active CRM)
      assert.equal(summary.fileDuplicateCount, 1); // Row 5 (internal Excel repeat)
      assert.equal(summary.errorCount, 1); // Row 6 (missing invNo)

      assert.equal(rows[0].status, "VALID");
      assert.equal(rows[0].action, "IMPORT");
      assert.equal(rows[1].status, "DUPLICATE");
      assert.equal(rows[1].duplicateSource, "CRM_EXISTING");
      assert.equal(rows[1].action, "SKIP");
      assert.equal(rows[2].status, "VALID");
      assert.equal(rows[3].status, "DUPLICATE");
      assert.equal(rows[3].duplicateSource, "EXCEL_INTERNAL");
      assert.equal(rows[3].action, "SKIP");
      assert.equal(rows[4].status, "ERROR");
    });

    await test("6. commitSession imports soft-deleted number cleanly, skips duplicates, preserves historical records", async () => {
      const choices = validatedRows.map((r) => ({
        rowNumber: r.rowNumber,
        action: r.action,
        customerAction: r.customerAction,
        selectedCustomerId: r.selectedCustomerId,
      }));
      const res = makeRes();
      await commitSession({ body: { importSessionId, choices } }, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.summary.created, 2);
      assert.equal(res.body.summary.skipped, 3); // CRM dup + Excel-internal dup + Error row
      assert.equal(res.body.summary.failed, 0);

      // Verify both soft-deleted and newly imported active record coexist cleanly
      const allOld = await col.find({ invoiceNumber: "SPM/OLD/22-23" }).toArray();
      assert.equal(allOld.length, 2);
      const origPreserved = allOld.find((d) => String(d._id) === String(softDeletedId1));
      const newActive = allOld.find((d) => String(d._id) !== String(softDeletedId1));
      assert.equal(origPreserved.isDeleted, true);
      assert.equal(origPreserved.notes, "Preserve historical soft-deleted record");
      assert.equal(newActive.isDeleted, false);

      // Active CRM invoice SPM/ACTIVE/01 remained untouched
      const activeOrig = await col.findOne({ invoiceNumber: "SPM/ACTIVE/01", isDeleted: false });
      assert.equal(activeOrig.totalAmount, 5900);
    });

    await test("7. commitSession prevents updating soft-deleted records and surfaces genuine DB insertion errors", async () => {
      const xlsxPath2 = path.join(tempDir, "test_errors.xlsx");
      const wb2 = XLSX.utils.book_new();
      const ws2 = XLSX.utils.aoa_to_sheet([
        ["Invoice Date", "Invoice No", "Party Name", "Taxable Amount", "Invoice Amount"],
        // Soft-deleted-only invoice forced to UPDATE -> must fail safely, not touch soft-deleted doc
        ["2026-12-03", "SPM/SOFT/24-25", "Test Construction Pvt Ltd", 9999, 9999],
        // Valid new row that we will collide via direct DB insert between validate & commit -> must fail, not skip
        ["2026-12-03", "SPM/RACE/01", "Test Construction Pvt Ltd", 1000, 1000],
      ]);
      XLSX.utils.book_append_sheet(wb2, ws2, "ALL INVOICE");
      XLSX.writeFile(wb2, xlsxPath2);

      const sid2 = "IMP-TEST-002";
      await ImportSession.create({
        importSessionId: sid2,
        originalFileName: "test_errors.xlsx",
        filePath: xlsxPath2,
        selectedSheet: "ALL INVOICE",
        expiresAt: new Date(Date.now() + 3600 * 1000),
      });

      const valRes = makeRes();
      await validateSession(
        { body: { importSessionId: sid2, selectedSheet: "ALL INVOICE", targetEntity: "Invoice", mappings } },
        valRes
      );
      assert.equal(valRes.statusCode, 200);
      assert.equal(valRes.body.summary.validCount, 2);

      // Simulate concurrent DB insert right before newInv.save() hits MongoDB so
      // activeInvoiceMap does not preload it and MongoDB throws a genuine E11000
      const origSave = Invoice.prototype.save;
      let injectedRace = false;
      Invoice.prototype.save = async function (...args) {
        if (!injectedRace && this.invoiceNumber === "SPM/RACE/01") {
          injectedRace = true;
          await col.insertOne({
            invoiceNumber: "SPM/RACE/01",
            invoiceType: "GST",
            customer: cust._id,
            subtotal: 100,
            totalTax: 0,
            totalAmount: 100,
            isDeleted: false,
          });
        }
        return origSave.apply(this, args);
      };

      const res = makeRes();
      try {
        await commitSession(
          {
            body: {
              importSessionId: sid2,
              choices: [
                { rowNumber: 2, action: "UPDATE", selectedCustomerId: cust._id.toString() },
                { rowNumber: 3, action: "IMPORT", selectedCustomerId: cust._id.toString() },
              ],
            },
          },
          res
        );
      } finally {
        Invoice.prototype.save = origSave;
      }

      assert.equal(res.statusCode, 200);
      assert.equal(res.body.summary.failed, 2);
      assert.equal(res.body.summary.created, 0);
      assert.equal(res.body.summary.updated, 0);
      assert.ok(res.body.errorReport.some((e) => e.problem === "Duplicate key database error"));

      // Soft-deleted SPM/SOFT/24-25 must still be untouched
      const untouchedSoft = await col.findOne({ _id: softDeletedId2 });
      assert.equal(untouchedSoft.isDeleted, true);
      assert.equal(untouchedSoft.totalAmount, 2360);
    });

    // ------------------------------------------------------------------------
    // 3. Invoice Controller & Document Numbering Consistency
    // ------------------------------------------------------------------------
    await test("8. updateInvoice, deleteInvoice, and updatePaymentStatus respect active vs soft-deleted records", async () => {
      // Create an active invoice we can edit
      const editable = await Invoice.create({
        invoiceNumber: "SPM/EDIT/01",
        invoiceType: "GST",
        customer: cust._id,
        subtotal: 500,
        totalTax: 90,
        totalAmount: 590,
        isDeleted: false,
      });

      // Editing to collide with another ACTIVE invoice (case-insensitive) -> 400
      const dupRes = makeRes();
      await updateInvoice(
        { params: { id: editable._id.toString() }, body: { invoiceNumber: "  spm/active/01  " } },
        dupRes
      );
      assert.equal(dupRes.statusCode, 400);

      // Editing to reuse a SOFT-DELETED-only invoice number -> 200
      const reuseRes = makeRes();
      await updateInvoice(
        { params: { id: editable._id.toString() }, body: { invoiceNumber: "SPM/SOFT/24-25" } },
        reuseRes
      );
      assert.equal(reuseRes.statusCode, 200);
      assert.equal(reuseRes.body.invoice.invoiceNumber, "SPM/SOFT/24-25");

      // Editing / payment-updating / deleting a soft-deleted invoice -> 404
      const softEditRes = makeRes();
      await updateInvoice(
        { params: { id: softDeletedId2.toString() }, body: { notes: "Should fail" } },
        softEditRes
      );
      assert.equal(softEditRes.statusCode, 404);

      const softPayRes = makeRes();
      await updatePaymentStatus(
        { params: { id: softDeletedId2.toString() }, body: { paymentStatus: "Paid", amountPaid: 2360 } },
        softPayRes
      );
      assert.equal(softPayRes.statusCode, 404);

      const softDelRes = makeRes();
      await deleteInvoice({ params: { id: softDeletedId2.toString() } }, softDelRes);
      assert.equal(softDelRes.statusCode, 404);
    });

    await test("9. Document numbering sync ignores soft-deleted invoices and tracks only active invoices", async () => {
      // Add a soft-deleted 2026-27 invoice with high sequence #99 and an active #03
      await Invoice.create({
        invoiceNumber: "SPM/99/2026-27",
        invoiceType: "GST",
        customer: cust._id,
        subtotal: 100,
        totalTax: 18,
        totalAmount: 118,
        isDeleted: true,
      });
      await Invoice.create({
        invoiceNumber: "SPM/03/2026-27",
        invoiceType: "GST",
        customer: cust._id,
        subtotal: 100,
        totalTax: 18,
        totalAmount: 118,
        isDeleted: false,
      });

      await syncExistingDocumentSequences({ Invoice });
      const seqDoc = await DocumentSequence.findOne({ documentType: "GST_INVOICE", year: 2026 });
      assert.equal(seqDoc.seq, 3);

      const nextNum = await generateDocumentNumber("INVOICE", { invoiceType: "GST", year: 2026 });
      assert.equal(nextNum.documentNumber, "SPM/04/2026-27");
    });

    await test("10. Rollback refuses to restore global unique index when colliding active+soft-deleted numbers exist", async () => {
      await assert.rejects(
        async () => rollbackInvoicePartialUniqueIndex(db, { dryRun: false }),
        /Cannot rollback to global unique index/
      );
    });

    await test("11. Rollback succeeds and restores invoiceNumber_1 when no active+deleted number collisions exist", async () => {
      // Remove only the newly created duplicate active copy so rollback preconditions are satisfied
      await col.deleteMany({ _id: { $ne: softDeletedId1 }, invoiceNumber: "SPM/OLD/22-23" });
      await col.deleteMany({ _id: { $ne: softDeletedId2 }, invoiceNumber: "SPM/SOFT/24-25" });

      const rbRes = await rollbackInvoicePartialUniqueIndex(db, { dryRun: false });
      assert.equal(rbRes.verified, true);
      const idxs = await col.indexes();
      assert.ok(idxs.some((i) => i.name === "invoiceNumber_1" && i.unique && !i.partialFilterExpression));
      assert.equal(idxs.some((i) => i.name === INVOICE_PARTIAL_INDEX_NAME), false);
    });

    console.log(`\nALL ${passed} TESTS PASSED.`);
  } finally {
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
    if (mongoose.connection.readyState === 1) {
      await db.dropDatabase();
      await mongoose.disconnect();
    }
  }
}

run().catch((err) => {
  console.error("\nTEST SUITE FAILED:", err);
  process.exit(1);
});
