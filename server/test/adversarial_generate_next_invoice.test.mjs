import assert from "node:assert/strict";
import path from "path";
import { fileURLToPath } from "url";
import { PDFDocument } from "pdf-lib";

import Invoice from "../model/invoiceModel.js";
import Customer from "../model/customerModel.js";
import Service from "../model/serviceModel.js";
import CompanySetting from "../model/companySettingModel.js";
import DocumentSequence from "../model/documentSequenceModel.js";
import AuditLog from "../model/auditLogModel.js";
import {
  generateNextInvoice,
  getInvoiceById,
  updateInvoice,
  calculateInvoiceTaxTotals,
  numberToWords as controllerNumberToWords,
} from "../controller/invoiceController.js";
import {
  generateInvoiceDocx,
  numberToWords as docGenNumberToWords,
} from "../utils/docGenerator.js";
import { blockEmployeeMutations } from "../middleware/rbacMiddleware.js";
import authMiddleware from "../middleware/authMiddleware.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverRoot = path.resolve(__dirname, "..");
process.chdir(serverRoot);

const findings = [];
const results = [];

async function probe(id, category, name, fn) {
  try {
    const detail = await fn();
    results.push({ id, category, name, status: "OBSERVED", detail: detail || "OK" });
    console.log(`  [${id}] ${name} -> ${detail || "OK"}`);
  } catch (err) {
    results.push({ id, category, name, status: "CRASH/FAIL", detail: err.message });
    console.log(`  [${id}] FAIL: ${name} -> ${err.message}`);
  }
}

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

const adminUser = {
  _id: "65a000000000000000000099",
  email: "admin@samarthpest.test",
  role: "admin",
};
const employeeUser = {
  _id: "65a000000000000000000088",
  email: "emp@samarthpest.test",
  role: "employee",
};

const custId = "65a000000000000000000020";
const custObj = {
  _id: custId,
  fullName: "Live Customer Name",
  address: "New Address",
  phone: "9999999999",
  email: "live@cust.test",
};
const srv1 = {
  _id: "65b000000000000000000001",
  serviceName: "Pest Control",
  desc: "Monthly treatment",
  amount: 10000,
  customer: custId,
};

const invoiceStore = new Map();
const auditLogs = [];
let seq = 0;
let forceSaveError = null;
let forceNumberAllocError = null;
let forceAuditError = null;
let forceFindOneError = null;
let saveDelayMs = 0;

const wrapQuery = (val) => ({
  populate() {
    return this;
  },
  select() {
    return this;
  },
  sort() {
    return this;
  },
  lean: async () => val,
  then(res, rej) {
    return Promise.resolve(val).then(res, rej);
  },
});

const seed = (data) => {
  const doc = new Invoice(data);
  const plain = doc.toObject();
  plain._id = String(doc._id);
  invoiceStore.set(plain._id, plain);
  return plain;
};

const origFindOne = Invoice.findOne;
const origFindById = Invoice.findById;
const origFind = Invoice.find;
const origCreate = Invoice.create;
const origFindOneAndUpdate = Invoice.findOneAndUpdate;
const origCustomerFindById = Customer.findById;
const origSrvFind = Service.find;
const origSettings = CompanySetting.findOne;
const origSeqUpdate = DocumentSequence.findOneAndUpdate;
const origAudit = AuditLog.create;

let mockCustomerLookup = custObj;

try {
  Customer.findById = (id) => {
    const val =
      mockCustomerLookup && String(id) === String(custId)
        ? mockCustomerLookup
        : null;
    return wrapQuery(val);
  };
  Invoice.findOne = (filter = {}) => {
    if (forceFindOneError) {
      return {
        populate() { return this; },
        then(_, rej) { return Promise.reject(forceFindOneError).catch(rej); },
        catch(fn) { return Promise.reject(forceFindOneError).catch(fn); },
      };
    }
    let found = null;
    for (const inv of invoiceStore.values()) {
      if (filter.isDeleted === false && inv.isDeleted) continue;
      if (filter._id && String(inv._id) !== String(filter._id)) continue;
      if (filter.generationRequestId !== undefined) {
        if (typeof filter.generationRequestId === "object") {
          // Simulate Mongo operator match if passed unsanitized
          if (filter.generationRequestId.$ne !== undefined && inv.generationRequestId !== filter.generationRequestId.$ne) {
            found = inv;
            break;
          }
          continue;
        }
        if (inv.generationRequestId !== filter.generationRequestId) continue;
      }
      found = inv;
      break;
    }
    if (!found) return wrapQuery(null);
    return wrapQuery({
      ...found,
      populate: async () => ({ ...found, customer: custObj, services: [srv1] }),
    });
  };

  Invoice.findById = (id) => wrapQuery(invoiceStore.get(String(id)) || null);
  Invoice.find = (filter = {}) => {
    const out = [];
    for (const inv of invoiceStore.values()) {
      if (filter.isDeleted === false && inv.isDeleted) continue;
      if (filter.generatedFromInvoice && String(inv.generatedFromInvoice || "") !== String(filter.generatedFromInvoice)) continue;
      out.push(inv);
    }
    return wrapQuery(out);
  };
  Invoice.create = async (data) => {
    if (saveDelayMs > 0) {
      await new Promise((r) => setTimeout(r, saveDelayMs));
    }
    if (forceSaveError) throw forceSaveError;
    const inst = new Invoice(data);
    await inst.validate();
    const plain = inst.toObject();
    plain._id = String(inst._id);
    plain.createdAt = new Date();
    plain.updatedAt = new Date();
    invoiceStore.set(plain._id, plain);
    return {
      ...plain,
      populate: async () => ({
        ...plain,
        customer: custObj,
        services: [srv1],
      }),
    };
  };
  Invoice.findOneAndUpdate = (f, q) => {
    const cur = invoiceStore.get(String(f._id));
    if (!cur) return wrapQuery(null);
    const upd = { ...cur, ...(q.$set || {}) };
    invoiceStore.set(String(f._id), upd);
    return wrapQuery(upd);
  };
  Service.find = (filter = {}) => {
    const ids = (filter._id?.$in || []).map(String);
    return wrapQuery(ids.includes(srv1._id) && String(srv1.customer) === String(filter.customer) ? [srv1] : []);
  };
  CompanySetting.findOne = () => wrapQuery({ numberingFinancialYear: "26-27", numberingYear: "2026" });
  DocumentSequence.findOneAndUpdate = async (filter) => {
    if (forceNumberAllocError) throw forceNumberAllocError;
    seq += 1;
    const prefix = filter?.documentType === "NON_GST_INVOICE" ? "SPMJ" : "SPM";
    return { seq, prefix, documentType: filter?.documentType };
  };
  AuditLog.create = async (entry) => {
    if (forceAuditError) throw forceAuditError;
    auditLogs.push(entry);
    return entry;
  };

  // Seed edge-case sources
  const standardSrc = seed({
    invoiceNumber: "SPM/01/2026-27",
    invoiceDate: new Date("2026-10-01T00:00:00.000Z"),
    dueDate: new Date("2026-10-15T00:00:00.000Z"),
    invoiceType: "GST",
    customer: custId,
    customerSnapshot: {
      fullName: "Historical Customer Name",
      address: "Historical Address",
      phone: "9800000000",
      gstNumber: "27AAAAA0000A1Z5",
    },
    services: [srv1._id],
    customServices: [],
    tax: { cgstPercentage: 9, cgstAmount: 900, sgstPercentage: 9, sgstAmount: 900, igstPercentage: 0, igstAmount: 0 },
    subtotal: 10000,
    totalTax: 1800,
    totalAmount: 11800,
    paymentStatus: "Paid",
    amountPaid: 11800,
    balanceAmount: 0,
    paymentMethod: "UPI",
    transactionReference: "TXN123",
    paymentHistory: [{ receivedAmount: 11800, mode: "UPI", balance: 0 }],
    revisionHistory: [{ reason: "old revision", previousSubtotal: 9000, newSubtotal: 10000 }],
    status: "Generated",
    isDeleted: false,
  });

  const cancelledSrc = seed({
    invoiceNumber: "SPM/02/2026-27",
    invoiceDate: new Date("2026-10-01T00:00:00.000Z"),
    dueDate: new Date("2026-10-15T00:00:00.000Z"),
    invoiceType: "GST",
    customer: custId,
    customerSnapshot: { fullName: "Cancelled Client", address: "Mumbai" },
    services: [srv1._id],
    tax: { cgstPercentage: 9, cgstAmount: 90, sgstPercentage: 9, sgstAmount: 90, igstPercentage: 0, igstAmount: 0 },
    subtotal: 1000,
    totalTax: 180,
    totalAmount: 1180,
    paymentStatus: "Cancelled",
    status: "Cancelled",
    isDeleted: false,
  });

  const deletedSrc = seed({
    invoiceNumber: "SPM/03/2026-27",
    invoiceDate: new Date("2026-10-01T00:00:00.000Z"),
    dueDate: new Date("2026-10-15T00:00:00.000Z"),
    invoiceType: "GST",
    customer: custId,
    subtotal: 1000,
    totalTax: 0,
    totalAmount: 1000,
    isDeleted: true,
  });

  const legacyNoSnapSrc = seed({
    invoiceNumber: "SPM/04/2026-27",
    invoiceDate: new Date("2026-10-01T00:00:00.000Z"),
    dueDate: new Date("2026-10-15T00:00:00.000Z"),
    invoiceType: "GST",
    customer: custId,
    services: [srv1._id],
    tax: { cgstPercentage: 9, cgstAmount: 450, sgstPercentage: 9, sgstAmount: 450, igstPercentage: 0, igstAmount: 0 },
    subtotal: 5000,
    totalTax: 900,
    totalAmount: 5900,
    isDeleted: false,
  });

  const nonGstSrc = seed({
    invoiceNumber: "SPMJ/01/2026-27",
    invoiceDate: new Date("2026-10-01T00:00:00.000Z"),
    dueDate: new Date("2026-10-15T00:00:00.000Z"),
    invoiceType: "NON_GST",
    customer: custId,
    customerSnapshot: { fullName: "NonGST Client", address: "Thane" },
    services: [srv1._id],
    tax: { cgstPercentage: 9, cgstAmount: 900, sgstPercentage: 9, sgstAmount: 900, igstPercentage: 0, igstAmount: 0 }, // stale tax fields!
    subtotal: 5000,
    totalTax: 0,
    totalAmount: 5000,
    isDeleted: false,
  });

  const overdueSrc = seed({
    invoiceNumber: "SPM/05/2026-27",
    invoiceDate: new Date("2026-08-01T00:00:00.000Z"),
    dueDate: new Date("2026-08-15T00:00:00.000Z"),
    invoiceType: "GST",
    customer: custId,
    customerSnapshot: { fullName: "Overdue Client", address: "Nashik" },
    services: [srv1._id],
    tax: { cgstPercentage: 9, cgstAmount: 450, sgstPercentage: 9, sgstAmount: 450, igstPercentage: 0, igstAmount: 0 },
    subtotal: 5000,
    totalTax: 900,
    totalAmount: 5900,
    paymentStatus: "Overdue",
    amountPaid: 1000,
    balanceAmount: 4900,
    isDeleted: false,
  });

  console.log("=== ADVERSARIAL PHASE 3: BACKEND VALIDATION & INJECTION ===");

  await probe("ADV-01", "Validation", "Invalid ObjectId", async () => {
    const res = makeRes();
    await generateNextInvoice({ params: { invoiceId: "not-an-objectid" }, body: {}, headers: {}, admin: adminUser }, res);
    return `HTTP ${res.statusCode}: ${res.body.message}`;
  });

  await probe("ADV-02", "Validation", "Non-existent ObjectId", async () => {
    const res = makeRes();
    await generateNextInvoice({ params: { invoiceId: "65f000000000000000000099" }, body: {}, headers: {}, admin: adminUser }, res);
    return `HTTP ${res.statusCode}: ${res.body.message}`;
  });

  await probe("ADV-03", "Validation", "Soft-deleted source invoice", async () => {
    const res = makeRes();
    await generateNextInvoice({ params: { invoiceId: deletedSrc._id }, body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 1000 }, headers: {}, admin: adminUser }, res);
    return `HTTP ${res.statusCode}: ${res.body.message}`;
  });

  await probe("ADV-04", "Validation", "Cancelled source invoice rejected (400, no seq consumed)", async () => {
    const seqBefore = seq;
    const res = makeRes();
    await generateNextInvoice({ params: { invoiceId: cancelledSrc._id }, body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 1000 }, headers: {}, admin: adminUser }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(seq, seqBefore, "Cancelled source must not consume invoice sequence number");
    return `HTTP ${res.statusCode}: ${res.body.message} (seqBurned=0)`;
  });

  await probe("ADV-05", "Validation", "Malformed req.body = null rejected (400)", async () => {
    const seqBefore = seq;
    const res = makeRes();
    await generateNextInvoice({ params: { invoiceId: standardSrc._id }, body: null, headers: {}, admin: adminUser }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(seq, seqBefore);
    return `HTTP ${res.statusCode}: ${res.body.message}`;
  });

  await probe("ADV-06", "Validation", "Whitespace-only subtotal '   ' rejected (400)", async () => {
    const seqBefore = seq;
    const res = makeRes();
    await generateNextInvoice({ params: { invoiceId: standardSrc._id }, body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: "   " }, headers: {}, admin: adminUser }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(seq, seqBefore);
    return `HTTP ${res.statusCode}: ${res.body.message}`;
  });

  await probe("ADV-07", "Validation", "Scientific notation subtotal '1.2345e1' rejected (400)", async () => {
    const seqBefore = seq;
    const res = makeRes();
    await generateNextInvoice({ params: { invoiceId: standardSrc._id }, body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: "1.2345e1" }, headers: {}, admin: adminUser }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(seq, seqBefore);
    return `HTTP ${res.statusCode}: ${res.body.message}`;
  });

  await probe("ADV-08", "Validation", "Zero subtotal (0) allowed policy check", async () => {
    const res = makeRes();
    await generateNextInvoice({ params: { invoiceId: standardSrc._id }, body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 0 }, headers: {}, admin: adminUser }, res);
    return `HTTP ${res.statusCode}, saved subtotal=${res.body.invoice?.subtotal}, total=${res.body.invoice?.totalAmount}`;
  });

  await probe("ADV-09", "Validation", "Trailing junk in date '2026-11-01garbage' rejected (400)", async () => {
    const seqBefore = seq;
    const res = makeRes();
    await generateNextInvoice({ params: { invoiceId: standardSrc._id }, body: { invoiceDate: "2026-11-01garbage", dueDate: "2026-11-15", subtotal: 1000 }, headers: {}, admin: adminUser }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(seq, seqBefore);
    return `HTTP ${res.statusCode}: ${res.body.message}`;
  });

  await probe("ADV-10", "Validation", "Out-of-range calendar years '9999-12-31' & '1899-12-31' rejected (400)", async () => {
    const seqBefore = seq;
    const rHigh = makeRes();
    await generateNextInvoice({ params: { invoiceId: standardSrc._id }, body: { invoiceDate: "2026-11-01", dueDate: "9999-12-31", subtotal: 1000 }, headers: {}, admin: adminUser }, rHigh);
    assert.equal(rHigh.statusCode, 400);
    const rLow = makeRes();
    await generateNextInvoice({ params: { invoiceId: standardSrc._id }, body: { invoiceDate: "1899-12-31", dueDate: "2026-11-15", subtotal: 1000 }, headers: {}, admin: adminUser }, rLow);
    assert.equal(rLow.statusCode, 400);
    assert.equal(seq, seqBefore);
    return `high HTTP ${rHigh.statusCode}, low HTTP ${rLow.statusCode}`;
  });

  await probe("ADV-11", "Validation", "Invalid calendar date '2026-02-30' rejected (400)", async () => {
    const seqBefore = seq;
    const res = makeRes();
    await generateNextInvoice({ params: { invoiceId: standardSrc._id }, body: { invoiceDate: "2026-02-30", dueDate: "2026-03-10", subtotal: 1000 }, headers: {}, admin: adminUser }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(seq, seqBefore);
    return `HTTP ${res.statusCode}: ${res.body.message}`;
  });

  await probe("ADV-12", "Validation", "Whitespace tax rate cgstPercentage='   ' rejected (400)", async () => {
    const seqBefore = seq;
    const res = makeRes();
    await generateNextInvoice({ params: { invoiceId: standardSrc._id }, body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 1000, cgstPercentage: "   ", sgstPercentage: 9 }, headers: {}, admin: adminUser }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(seq, seqBefore);
    return `HTTP ${res.statusCode}: ${res.body.message}`;
  });

  await probe("ADV-13", "Validation", "Invalid service IDs rejected (400)", async () => {
    const seqBefore = seq;
    const res = makeRes();
    await generateNextInvoice({ params: { invoiceId: standardSrc._id }, body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 1000, services: ["invalid-id", "bad-id"] }, headers: {}, admin: adminUser }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(seq, seqBefore);
    const rForeign = makeRes();
    await generateNextInvoice({ params: { invoiceId: standardSrc._id }, body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 1000, services: ["65f000000000000000000777"] }, headers: {}, admin: adminUser }, rForeign);
    assert.equal(rForeign.statusCode, 400);
    assert.equal(seq, seqBefore);
    return `invalid HTTP ${res.statusCode}, foreign HTTP ${rForeign.statusCode}`;
  });

  await probe("ADV-14", "Validation", "Duplicate service IDs deduplicated", async () => {
    const res = makeRes();
    await generateNextInvoice({ params: { invoiceId: standardSrc._id }, body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 1000, services: [srv1._id, srv1._id] }, headers: {}, admin: adminUser }, res);
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.invoice?.services?.length, 1);
    return `HTTP ${res.statusCode}, services count=${res.body.invoice?.services?.length}`;
  });

  await probe("ADV-15", "Validation", "customServices null/whitespace/negative/>2 decimals/scientific rejected (400)", async () => {
    const seqBefore = seq;
    const cases = [null, "   ", -5, 100.456, "1e2"];
    for (const badAmt of cases) {
      const r = makeRes();
      await generateNextInvoice({
        params: { invoiceId: standardSrc._id },
        body: {
          invoiceDate: "2026-11-01",
          dueDate: "2026-11-15",
          subtotal: 1000,
          customServices: [{ serviceName: "Bad Amt", amount: badAmt }],
        },
        headers: {},
        admin: adminUser,
      }, r);
      assert.equal(r.statusCode, 400, `Expected 400 for customServices amount=${JSON.stringify(badAmt)}`);
    }
    assert.equal(seq, seqBefore);
    return `All ${cases.length} invalid customServices amounts rejected (400, seqBurned=0)`;
  });

  await probe("ADV-16", "Security", "Injection of paymentHistory/amountPaid/paymentStatus/invoiceNumber/generatedFromInvoice/revisionHistory/generatedBy", async () => {
    const res = makeRes();
    await generateNextInvoice({
      params: { invoiceId: standardSrc._id },
      body: {
        invoiceDate: "2026-11-01",
        dueDate: "2026-11-15",
        subtotal: 1000,
        invoiceNumber: "HACKED-999",
        paymentStatus: "Paid",
        amountPaid: 1180,
        paymentHistory: [{ receivedAmount: 1180 }],
        revisionHistory: [{ reason: "hacked" }],
        generatedFromInvoice: nonGstSrc._id,
        generationType: "ORIGINAL",
        generatedBy: employeeUser._id,
        isDeleted: true,
        tds: 500,
        rtn: 200,
      },
      headers: {},
      admin: adminUser,
    }, res);
    const inv = res.body.invoice;
    const intact =
      inv.invoiceNumber !== "HACKED-999" &&
      inv.paymentStatus === "Pending" &&
      inv.amountPaid === 0 &&
      inv.paymentHistory.length === 0 &&
      inv.revisionHistory.length === 0 &&
      String(inv.generatedFromInvoice) === standardSrc._id &&
      inv.generationType === "MANUAL_COPY" &&
      String(inv.generatedBy) === adminUser._id &&
      inv.isDeleted === false &&
      inv.tds === 0 &&
      inv.rtn === 0;
    if (!intact) findings.push("CRITICAL: Protected field injection succeeded!");
    return `Protected fields intact=${intact}, invNo=${inv.invoiceNumber}, paid=${inv.amountPaid}, status=${inv.paymentStatus}`;
  });

  await probe("ADV-17", "Security", "Non-string / oversized / object clientRequestId rejected (400)", async () => {
    const seqBefore = seq;
    const badIds = [{ $ne: "" }, ["a"], null, "x".repeat(129)];
    for (const badId of badIds) {
      const r = makeRes();
      await generateNextInvoice({
        params: { invoiceId: standardSrc._id },
        body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 1000, clientRequestId: badId },
        headers: {},
        admin: adminUser,
      }, r);
      assert.equal(r.statusCode, 400, `Expected 400 for clientRequestId=${JSON.stringify(badId)}`);
    }
    assert.equal(seq, seqBefore);
    return `All ${badIds.length} invalid clientRequestId payloads rejected (400, seqBurned=0)`;
  });

  await probe("ADV-18", "Security", "Non-string text fields rejected (400)", async () => {
    const seqBefore = seq;
    const fields = [
      "notes",
      "particulars",
      "workOrderNumber",
      "gstNumber",
      "hsnCode",
      "sacCode",
      "premisesTreated",
      "treatmentType",
      "contractPeriod",
      "billingPeriod",
    ];
    for (const f of fields) {
      const r = makeRes();
      await generateNextInvoice({
        params: { invoiceId: standardSrc._id },
        body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 1000, [f]: { $ne: null } },
        headers: {},
        admin: adminUser,
      }, r);
      assert.equal(r.statusCode, 400, `Expected 400 for object field ${f}`);
    }
    assert.equal(seq, seqBefore);
    return `All ${fields.length} text fields rejected object injection (400, seqBurned=0)`;
  });

  console.log("\n=== ADVERSARIAL PHASE 4 & 5: FINANCIAL, SNAPSHOT, NON-GST, WORDS ===");

  await probe("ADV-19", "Financial", "Overdue source invoice resets to Pending / 0 paid", async () => {
    const res = makeRes();
    await generateNextInvoice({
      params: { invoiceId: overdueSrc._id },
      body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 5000 },
      headers: {},
      admin: adminUser,
    }, res);
    const inv = res.body.invoice;
    return `HTTP ${res.statusCode}, status=${inv.paymentStatus}, paid=${inv.amountPaid}, bal=${inv.balanceAmount}`;
  });

  await probe("ADV-20", "Snapshot", "Legacy source invoice with missing customerSnapshot falls back to Customer (and handles deleted customer)", async () => {
    mockCustomerLookup = custObj;
    const res = makeRes();
    await generateNextInvoice({
      params: { invoiceId: legacyNoSnapSrc._id },
      body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 5000 },
      headers: {},
      admin: adminUser,
    }, res);
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.invoice.customerSnapshot?.fullName, custObj.fullName);

    // Deleted/missing customer degrades gracefully without undefined name
    mockCustomerLookup = null;
    const resMissing = makeRes();
    await generateNextInvoice({
      params: { invoiceId: legacyNoSnapSrc._id },
      body: { invoiceDate: "2026-11-02", dueDate: "2026-11-16", subtotal: 5000 },
      headers: {},
      admin: adminUser,
    }, resMissing);
    mockCustomerLookup = custObj;
    assert.equal(resMissing.statusCode, 201);
    assert.notEqual(resMissing.body.invoice.customerSnapshot?.fullName, "undefined");
    assert.ok(typeof resMissing.body.invoice.customerSnapshot?.fullName === "string");
    return `found=${JSON.stringify(res.body.invoice.customerSnapshot.fullName)}, missing=${JSON.stringify(resMissing.body.invoice.customerSnapshot.fullName)}`;
  });

  await probe("ADV-21", "Tax", "Non-GST source invoice with stale tax fields keeps tax=0", async () => {
    const res = makeRes();
    await generateNextInvoice({
      params: { invoiceId: nonGstSrc._id },
      body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 5000 },
      headers: {},
      admin: adminUser,
    }, res);
    const inv = res.body.invoice;
    assert.equal(inv.totalTax, 0);
    assert.equal(inv.tax.cgstAmount, 0);
    assert.equal(inv.totalAmount, 5000);
    return `HTTP ${res.statusCode}, type=${inv.invoiceType}, totalTax=${inv.totalTax}, cgst=${inv.tax.cgstAmount}, total=${inv.totalAmount}`;
  });

  await probe("ADV-22", "Tax", "Switch Non-GST to GST does NOT inherit stale DB rates; explicit rates mutually exclusive", async () => {
    const resDefault = makeRes();
    await generateNextInvoice({
      params: { invoiceId: nonGstSrc._id },
      body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 5000, invoiceType: "GST" },
      headers: {},
      admin: adminUser,
    }, resDefault);
    const invDef = resDefault.body.invoice;
    assert.equal(invDef.invoiceType, "GST");
    assert.equal(invDef.tax.cgstPercentage, 0);
    assert.equal(invDef.tax.sgstPercentage, 0);
    assert.equal(invDef.totalTax, 0);

    const resIgst = makeRes();
    await generateNextInvoice({
      params: { invoiceId: nonGstSrc._id },
      body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 5000, invoiceType: "GST", igstPercentage: 18 },
      headers: {},
      admin: adminUser,
    }, resIgst);
    const invIgst = resIgst.body.invoice;
    assert.equal(invIgst.tax.igstPercentage, 18);
    assert.equal(invIgst.tax.cgstPercentage, 0);
    assert.equal(invIgst.tax.sgstPercentage, 0);
    assert.equal(invIgst.totalTax, 900);
    return `default(totalTax=${invDef.totalTax}), igst18(cgst=${invIgst.tax.cgstPercentage}, igst=${invIgst.tax.igstPercentage}, totalTax=${invIgst.totalTax})`;
  });

  await probe("ADV-23", "Words", "Decimal total amountInWords consistent (invoiceController vs docGenerator)", async () => {
    const ctrlWords = controllerNumberToWords(1000.50);
    const docWords = docGenNumberToWords(1000.50);
    assert.ok(ctrlWords.includes("Fifty"), `Controller words must include paise: ${ctrlWords}`);
    assert.ok(docWords.includes("FIFTY"), `DocGen words must include paise: ${docWords}`);
    assert.equal(docWords, `RUPEES ${ctrlWords.toUpperCase()} ONLY`);
    return `controller='${ctrlWords}' vs docGen='${docWords}'`;
  });

  await probe("ADV-24", "Tax", "Floating-point edge rounding subtotal=999.99 @ 9% CGST + 9% SGST", async () => {
    const t = calculateInvoiceTaxTotals({ subtotal: 999.99, invoiceType: "GST", cgstPercentage: 9, sgstPercentage: 9 });
    return `cgst=${t.tax.cgstAmount}, sgst=${t.tax.sgstAmount}, totalTax=${t.totalTax}, total=${t.totalAmount}`;
  });

  await probe("ADV-25", "Tax", "100% IGST rate and very large subtotal (1e10)", async () => {
    const t = calculateInvoiceTaxTotals({ subtotal: 1e10, invoiceType: "GST", igstPercentage: 100 });
    return `igst=${t.tax.igstAmount}, total=${t.totalAmount}`;
  });

  console.log("\n=== ADVERSARIAL PHASE 6 & 7: CONCURRENCY & PARTIAL FAILURES ===");

  await probe("ADV-26", "Concurrency", "Two concurrent identical requests with same clientRequestId", async () => {
    saveDelayMs = 30;
    const reqBase = (id) => ({
      params: { invoiceId: standardSrc._id },
      body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 2222, clientRequestId: id },
      headers: {},
      admin: adminUser,
    });
    const r1 = makeRes();
    const r2 = makeRes();
    await Promise.all([generateNextInvoice(reqBase("conc-same-1"), r1), generateNextInvoice(reqBase("conc-same-1"), r2)]);
    saveDelayMs = 0;
    return `r1=${r1.statusCode}, r2=${r2.statusCode} (${r2.body?.message || r1.body?.message})`;
  });

  await probe("ADV-27", "Concurrency", "5 concurrent legitimate requests produce 5 unique sequential invoice numbers", async () => {
    const before = invoiceStore.size;
    const ress = Array.from({ length: 5 }, () => makeRes());
    await Promise.all(
      ress.map((r, i) =>
        generateNextInvoice(
          {
            params: { invoiceId: standardSrc._id },
            body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 1000 + i, clientRequestId: `conc-uniq-${i}` },
            headers: {},
            admin: adminUser,
          },
          r,
        ),
      ),
    );
    const nums = ress.map((r) => r.body.invoice?.invoiceNumber);
    const uniq = new Set(nums);
    assert.equal(uniq.size, 5, "All 5 concurrent invoices must have unique numbers");
    assert.equal(invoiceStore.size - before, 5);
    return `Created 5 unique: ${nums.join(", ")}`;
  });

  await probe("ADV-28", "Failure", "Invoice save fails AFTER sequence number allocation", async () => {
    const seqBefore = seq;
    const countBefore = invoiceStore.size;
    forceSaveError = new Error("Simulated DB write failure");
    const res = makeRes();
    await generateNextInvoice(
      {
        params: { invoiceId: standardSrc._id },
        body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 1000, clientRequestId: "fail-save-1" },
        headers: {},
        admin: adminUser,
      },
      res,
    );
    forceSaveError = null;
    if (seq > seqBefore) {
      findings.push("MEDIUM (Pre-existing non-txn pattern): Sequence number incremented and skipped when Invoice.create fails after allocation.");
    }
    return `HTTP ${res.statusCode}, recordsCreated=${invoiceStore.size - countBefore}, seqBurned=${seq - seqBefore}`;
  });

  await probe("ADV-29", "Failure", "Sequence allocation failure leaves no invoice", async () => {
    const countBefore = invoiceStore.size;
    forceNumberAllocError = new Error("Sequence DB down");
    const res = makeRes();
    await generateNextInvoice(
      {
        params: { invoiceId: standardSrc._id },
        body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 1000, clientRequestId: "fail-seq-1" },
        headers: {},
        admin: adminUser,
      },
      res,
    );
    forceNumberAllocError = null;
    return `HTTP ${res.statusCode}, recordsCreated=${invoiceStore.size - countBefore}`;
  });

  await probe("ADV-30", "Failure", "Audit logging failure does NOT crash invoice creation", async () => {
    forceAuditError = new Error("AuditLog disk full");
    const res = makeRes();
    await generateNextInvoice(
      {
        params: { invoiceId: standardSrc._id },
        body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 1000, clientRequestId: "fail-audit-1" },
        headers: {},
        admin: adminUser,
      },
      res,
    );
    forceAuditError = null;
    return `HTTP ${res.statusCode}, invNo=${res.body.invoice?.invoiceNumber}`;
  });

  await probe("ADV-31", "Failure", "Source retrieval DB error returns 500 cleanly", async () => {
    forceFindOneError = new Error("Mongo network error");
    const res = makeRes();
    await generateNextInvoice(
      {
        params: { invoiceId: standardSrc._id },
        body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 1000 },
        headers: {},
        admin: adminUser,
      },
      res,
    );
    forceFindOneError = null;
    return `HTTP ${res.statusCode}: ${res.body.message}`;
  });

  console.log("\n=== ADVERSARIAL PHASE 11: AUTH & RBAC ===");

  await probe("ADV-32", "Auth", "Unauthenticated request blocked by authMiddleware (401)", async () => {
    const res = makeRes();
    let nextCalled = false;
    await authMiddleware({ headers: {}, query: {} }, res, () => { nextCalled = true; });
    return `HTTP ${res.statusCode}, nextCalled=${nextCalled}`;
  });

  await probe("ADV-33", "RBAC", "Employee POST /:invoiceId/generate-next allowed by blockEmployeeMutations (matches POST /create)", async () => {
    const res = makeRes();
    let nextCalled = false;
    blockEmployeeMutations({ method: "POST", user: employeeUser, originalUrl: "/api/invoices/1/generate-next" }, res, () => { nextCalled = true; });
    return `nextCalled=${nextCalled}`;
  });

  await probe("ADV-34", "PDF", "PDF generation for long customer name, long desc, decimal amounts", async () => {
    const res = makeRes();
    await generateNextInvoice(
      {
        params: { invoiceId: standardSrc._id },
        body: {
          invoiceDate: "2026-12-01",
          dueDate: "2026-12-20",
          subtotal: 12345.67,
          customServices: [
            {
              serviceName: "Comprehensive Anti-Termite & General Pest Management Service With Extended Multi-Floor Perimeter Coverage",
              desc: "Detailed treatment across basement, ground lobby, mezzanines, terrace tanks, shafts, and external drainage lines.",
              amount: 12345.67,
            },
          ],
          clientRequestId: "adv-pdf-long",
        },
        headers: {},
        admin: adminUser,
      },
      res,
    );
    const inv = res.body.invoice;
    inv.customerSnapshot.fullName = "Extremely Long Private Limited Industrial Manufacturing Corporation Of Maharashtra";
    const docRes = await generateInvoiceDocx(inv);
    if (docRes.isPdfDirect) {
      const pdfDoc = await PDFDocument.load(docRes.buffer);
      return `PDF pages=${pdfDoc.getPageCount()}, invNo=${docRes.data.invoiceNumber}, total=${docRes.data.totalAmount}`;
    }
    return `DOCX generated, bytes=${docRes.buffer.length}, invNo=${docRes.data.invoiceNumber}`;
  });

  await probe("ADV-35", "Idempotency", "Schema defines partial unique index on generationRequestId (BUG-03)", async () => {
    const indexes = Invoice.schema.indexes();
    const match = indexes.find(([fields, opts]) => fields?.generationRequestId === 1 && opts?.unique === true);
    assert.ok(match, "Missing unique index on generationRequestId");
    const opts = match[1];
    assert.equal(opts.name, "generationRequestId_active_unique");
    assert.deepEqual(opts.partialFilterExpression, {
      isDeleted: false,
      generationRequestId: { $type: "string", $gt: "" },
    });
    return `name=${opts.name}, partialFilter=${JSON.stringify(opts.partialFilterExpression)}`;
  });

  await probe("ADV-36", "Idempotency", "Multi-instance E11000 simulation returns existing invoice (BUG-03)", async () => {
    const reqKey = "multi-inst-e11000-key";
    // First instance saves the invoice
    const r1 = makeRes();
    await generateNextInvoice({
      params: { invoiceId: standardSrc._id },
      body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 3333, clientRequestId: reqKey },
      headers: {},
      admin: adminUser,
    }, r1);
    assert.equal(r1.statusCode, 201);
    const savedInvNo = r1.body.invoice.invoiceNumber;

    // Simulate a second Node.js instance: pre-check misses due to race, Invoice.create throws E11000
    const prevFindOne = Invoice.findOne;
    const prevCreate = Invoice.create;
    let firstLookup = true;
    let createAttempted = false;
    Invoice.findOne = (filter = {}) => {
      if (filter.generationRequestId === reqKey && firstLookup) {
        firstLookup = false;
        return wrapQuery(null); // Miss on racing instance's initial check
      }
      return prevFindOne(filter);
    };
    Invoice.create = async () => {
      createAttempted = true;
      const err = new Error("E11000 duplicate key error collection: invoices index: generationRequestId_active_unique");
      err.code = 11000;
      err.keyPattern = { generationRequestId: 1 };
      throw err;
    };

    const r2 = makeRes();
    try {
      await generateNextInvoice({
        params: { invoiceId: standardSrc._id },
        body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 3333, clientRequestId: reqKey },
        headers: {},
        admin: adminUser,
      }, r2);
    } finally {
      Invoice.findOne = prevFindOne;
      Invoice.create = prevCreate;
    }

    assert.equal(createAttempted, true);
    assert.equal(r2.statusCode, 200);
    assert.equal(r2.body.duplicate, true);
    assert.equal(r2.body.invoice.invoiceNumber, savedInvNo);
    return `HTTP ${r2.statusCode}, duplicate=${r2.body.duplicate}, returned=${r2.body.invoice.invoiceNumber}`;
  });

  await probe("ADV-37", "Idempotency", "Lost HTTP response retry returns same invoice; distinct keys create distinct invoices", async () => {
    const countBefore = invoiceStore.size;
    const r1 = makeRes();
    await generateNextInvoice({
      params: { invoiceId: standardSrc._id },
      body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 4444, clientRequestId: "lost-resp-key" },
      headers: {},
      admin: adminUser,
    }, r1);
    assert.equal(r1.statusCode, 201);

    // Retry with same key (as if HTTP response was lost)
    const rRetry = makeRes();
    await generateNextInvoice({
      params: { invoiceId: standardSrc._id },
      body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 4444, clientRequestId: "lost-resp-key" },
      headers: {},
      admin: adminUser,
    }, rRetry);
    assert.equal(rRetry.statusCode, 200);
    assert.equal(rRetry.body.duplicate, true);
    assert.equal(rRetry.body.invoice.invoiceNumber, r1.body.invoice.invoiceNumber);

    // Legitimate second request with different key
    const r2 = makeRes();
    await generateNextInvoice({
      params: { invoiceId: standardSrc._id },
      body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 4444, clientRequestId: "distinct-key-2" },
      headers: {},
      admin: adminUser,
    }, r2);
    assert.equal(r2.statusCode, 201);
    assert.notEqual(r2.body.invoice.invoiceNumber, r1.body.invoice.invoiceNumber);
    assert.equal(invoiceStore.size - countBefore, 2);
    return `retry returned ${rRetry.body.invoice.invoiceNumber}, distinct created ${r2.body.invoice.invoiceNumber}`;
  });

  console.log("\n=== SUMMARY OF REPRODUCED FINDINGS ===");
  for (const f of findings) {
    console.log(`  - ${f}`);
  }
  const failed = results.filter((r) => r.status === "CRASH/FAIL");
  console.log(`\nTotal adversarial probes executed: ${results.length}`);
  console.log(`Failed assertions: ${failed.length}`);
  console.log(`Findings reproduced: ${findings.length}`);
  if (failed.length > 0) {
    process.exitCode = 1;
  }
} finally {
  Invoice.findOne = origFindOne;
  Invoice.findById = origFindById;
  Invoice.find = origFind;
  Invoice.create = origCreate;
  Invoice.findOneAndUpdate = origFindOneAndUpdate;
  Customer.findById = origCustomerFindById;
  Service.find = origSrvFind;
  CompanySetting.findOne = origSettings;
  DocumentSequence.findOneAndUpdate = origSeqUpdate;
  AuditLog.create = origAudit;
}
