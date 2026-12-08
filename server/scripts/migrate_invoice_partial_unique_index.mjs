import dotenv from "dotenv";
dotenv.config({ path: "./server/.env" });
dotenv.config({ path: "./.env" });
dotenv.config();

import dns from "dns";
if (dns.setDefaultResultOrder) dns.setDefaultResultOrder("ipv4first");

import mongoose from "mongoose";
import {
  migrateInvoicePartialUniqueIndex,
  rollbackInvoicePartialUniqueIndex,
} from "../utils/dbIndexMigration.js";

const args = process.argv.slice(2);
const isExecute = args.includes("--execute");
const isRollback = args.includes("--rollback");
const allowAtlas = args.includes("--allow-atlas");

const uriArgIdx = args.indexOf("--uri");
const customUri =
  uriArgIdx !== -1 && args[uriArgIdx + 1] ? args[uriArgIdx + 1] : null;

async function main() {
  const modeLabel = isRollback
    ? isExecute
      ? "ROLLBACK (LIVE EXECUTION)"
      : "ROLLBACK (DRY RUN - NO WRITES)"
    : isExecute
    ? "MIGRATION (LIVE EXECUTION)"
    : "MIGRATION (DRY RUN - NO WRITES)";

  console.log("================================================================================");
  console.log("  SAMARTH CRM — INVOICE PARTIAL UNIQUE INDEX MIGRATION");
  console.log(`  MODE: ${modeLabel}`);
  console.log("================================================================================\n");

  const uri = customUri || process.env.MONGO_URI;
  if (!uri) {
    throw new Error("MONGO_URI not found. Set server/.env or pass --uri <mongodb_uri>.");
  }

  console.log("1. Connecting to MongoDB...");
  console.log("   URI:", uri.replace(/:[^:@]+@/, ":****@"));
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });

  const db = mongoose.connection.db;
  const dbName = mongoose.connection.name;
  const host = mongoose.connection.host;
  console.log(`   Connected to database '${dbName}' on host '${host}'.\n`);

  if (host.includes("mongodb.net") && isExecute && !allowAtlas) {
    throw new Error(
      "SAFETY ABORT: Target is MongoDB Atlas. Pass --allow-atlas to execute writes against Atlas."
    );
  }

  const result = isRollback
    ? await rollbackInvoicePartialUniqueIndex(db, { dryRun: !isExecute })
    : await migrateInvoicePartialUniqueIndex(db, { dryRun: !isExecute });

  if (result.inspection) {
    console.log("2. Invoice Collection Inspection:");
    console.log(`   • Total invoices:                  ${result.inspection.totalInvoices}`);
    console.log(`   • Active (isDeleted: false):       ${result.inspection.activeInvoices}`);
    console.log(`   • Soft-deleted (isDeleted: true):  ${result.inspection.softDeletedInvoices}`);
    console.log(`   • Missing / null isDeleted:        ${result.inspection.missingOrNullIsDeleted}\n`);
  }

  console.log("3. Before Indexes:");
  console.log(JSON.stringify(result.beforeIndexes, null, 2));

  const actionList = result.dryRun ? result.plannedActions : result.executedActions;
  console.log(`\n4. ${result.dryRun ? "Planned Actions" : "Executed Actions"}:`);
  if (!actionList || actionList.length === 0) {
    console.log("   • None (already in target state).");
  } else {
    for (const act of actionList) {
      console.log(`   • ${act}`);
    }
  }

  console.log("\n5. After Indexes:");
  console.log(JSON.stringify(result.afterIndexes, null, 2));
  console.log(`\n6. Verification Status: ${result.verified ? "VERIFIED" : "PENDING EXECUTION / NOT YET MIGRATED"}`);
}

main()
  .catch((err) => {
    console.error("\nMigration failed:", err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect().catch(() => {});
    }
  });
