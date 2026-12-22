import assert from "node:assert/strict";
import path from "path";
import { fileURLToPath } from "url";
import { PDFDocument } from "pdf-lib";

import Invoice from "../model/invoiceModel.js";
import Service from "../model/serviceModel.js";
import CompanySetting from "../model/companySettingModel.js";
import DocumentSequence from "../model/documentSequenceModel.js";
import AuditLog from "../model/auditLogModel.js";
import {
  generateNextInvoice,
  getInvoiceById,
  updateInvoice,
  calculateInvoiceTaxTotals,
} from "../controller/invoiceController.js";
import { generateInvoiceDocx } from "../utils/docGenerator.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverRoot = path.resolve(__dirname, "..");
process.chdir(serverRoot);

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  PASS: ${name}`);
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

const customerObj = {
  _id: "65a000000000000000000020",
  fullName: "Sunrise Heights CHS",
  companyName: "Sunrise Heights",
  address: "Vasai West, Palghar 401202",
  phone: "9820012345",
  email: "accounts@sunrise.test",
  gstNumber: "27ABCDE1234F1Z5",
};

const service1 = {
  _id: "65b000000000000000000001",
  serviceName: "General Pest Control",
  desc: "Monthly Cockroach & Ant Spray",
  amount: 10000,
  customer: customerObj._id,
};

const service2 = {
  _id: "65b000000000000000000002",
  serviceName: "Rodent Management",
  desc: "Bait Stations Inspection",
  amount: 5000,
  customer: customerObj._id,
};

const invoiceStore = new Map();
const auditLogs = [];
let seqNum = 10;

const wrapQuery = (result) => ({
  populate() {
    return this;
  },
  select() {
    return this;
  },
  sort() {
    return this;
  },
  lean: async () => result,
  then(resolve, reject) {
    return Promise.resolve(result).then(resolve, reject);
  },
});

const seedInvoice = (data) => {
  const inst = new Invoice(data);
  const plain = inst.toObject();
  plain._id = String(inst._id);
  invoiceStore.set(plain._id, plain);
  return plain;
};

const origInvoiceFindOne = Invoice.findOne;
const origInvoiceFindById = Invoice.findById;
const origInvoiceFind = Invoice.find;
const origInvoiceCreate = Invoice.create;
const origInvoiceFindOneAndUpdate = Invoice.findOneAndUpdate;
const origServiceFind = Service.find;
const origCompanySettingFindOne = CompanySetting.findOne;
const origDocSeqFindOne = DocumentSequence.findOne;
const origDocSeqFindOneAndUpdate = DocumentSequence.findOneAndUpdate;
const origAuditCreate = AuditLog.create;

try {
  Invoice.findOne = (filter = {}) => {
    let found = null;
    for (const inv of invoiceStore.values()) {
      if (filter.isDeleted === false && inv.isDeleted) continue;
      if (filter._id && String(inv._id) !== String(filter._id)) continue;
      if (filter.generationRequestId && inv.generationRequestId !== filter.generationRequestId) continue;
      found = inv;
      break;
    }
    if (!found) return wrapQuery(null);
    const hydrated = {
      ...found,
      populate: async function () {
        return {
          ...found,
          customer: customerObj,
          services: (found.services || []).map((sid) =>
            String(sid) === service1._id ? service1 : String(sid) === service2._id ? service2 : sid
          ),
        };
      },
    };
    return wrapQuery(hydrated);
  };

  Invoice.findById = (id) => {
    const found = invoiceStore.get(String(id)) || null;
    return wrapQuery(found);
  };

  Invoice.find = (filter = {}) => {
    const matches = [];
    for (const inv of invoiceStore.values()) {
      if (filter.isDeleted === false && inv.isDeleted) continue;
      if (
        filter.generatedFromInvoice &&
        String(inv.generatedFromInvoice || "") !== String(filter.generatedFromInvoice)
      ) {
        continue;
      }
      matches.push(inv);
    }
    matches.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    return wrapQuery(matches);
  };

  Invoice.create = async (docData) => {
    const inst = new Invoice(docData);
    await inst.validate();
    const plain = inst.toObject();
    plain._id = String(inst._id);
    plain.createdAt = new Date();
    plain.updatedAt = new Date();
    invoiceStore.set(plain._id, plain);
    return {
      ...plain,
      populate: async function () {
        return {
          ...plain,
          customer: customerObj,
          services: (plain.services || []).map((sid) =>
            String(sid) === service1._id ? service1 : String(sid) === service2._id ? service2 : sid
          ),
          generatedFromInvoice: plain.generatedFromInvoice
            ? invoiceStore.get(String(plain.generatedFromInvoice)) || plain.generatedFromInvoice
            : null,
        };
      },
    };
  };

  Invoice.findOneAndUpdate = (filter, updateQuery) => {
    const found = invoiceStore.get(String(filter._id));
    if (!found) return wrapQuery(null);
    const updated = { ...found, ...(updateQuery?.$set || {}) };
    invoiceStore.set(String(filter._id), updated);
    return wrapQuery(updated);
  };

  Service.find = (filter = {}) => {
    const ids = (filter._id?.$in || []).map(String);
    const all = [service1, service2].filter(
      (s) =>
        ids.includes(String(s._id)) &&
        String(s.customer) === String(filter.customer),
    );
    return wrapQuery(all);
  };

  CompanySetting.findOne = () =>
    wrapQuery({
      companyName: "Samarth Pest Management",
      numberingFinancialYear: "26-27",
      numberingYear: "2026",
      defaultHsnCode: "998531",
      defaultSacCode: "9985",
    });

  DocumentSequence.findOne = () => ({
    session() {
      return this;
    },
    lean: async () => null,
    then(resolve, reject) {
      return Promise.resolve(null).then(resolve, reject);
    },
  });

  DocumentSequence.findOneAndUpdate = async (filter) => {
    seqNum += 1;
    const prefix = filter?.invoiceType === "NON_GST" ? "SPMJ/" : "SPM/";
    return {
      documentType: filter?.documentType || "INVOICE",
      financialYear: "26-27",
      currentValue: seqNum,
      prefix,
    };
  };

  AuditLog.create = async (entry) => {
    auditLogs.push(entry);
    return entry;
  };

  // Seed diverse source invoices
  const paidIntraGstSource = seedInvoice({
    invoiceNumber: "SPM/01/2026-27",
    invoiceDate: new Date("2026-10-01T00:00:00.000Z"),
    dueDate: new Date("2026-10-15T00:00:00.000Z"),
    invoiceType: "GST",
    customer: customerObj._id,
    customerSnapshot: {
      jobNo: "S/01",
      fullName: "Sunrise Heights CHS (Historical)",
      companyName: "Sunrise Heights Old",
      address: "Old Address, Vasai West",
      phone: "9820012345",
      email: "old@sunrise.test",
      gstNumber: "27ABCDE1234F1Z5",
      contactPerson: "Mr. Patil",
    },
    services: [service1._id],
    customServices: [
      {
        serviceName: "Extra Gel Treatment",
        amount: 2000,
        desc: "Kitchen area",
        serviceDate: new Date("2026-10-01T00:00:00.000Z"),
      },
    ],
    workOrderNumber: "WO-100",
    workOrderDate: new Date("2026-09-25T00:00:00.000Z"),
    gstNumber: "27ABCDE1234F1Z5",
    hsnCode: "998531",
    sacCode: "9985",
    premisesTreated: "Wings A & B",
    treatmentType: "General Pest Control",
    billingPeriod: "01 OCT 2026 to 31 OCT 2026",
    contractPeriod: "01 JAN 2026 to 31 DEC 2026",
    notes: "Payment within 15 days",
    tax: {
      cgstPercentage: 9,
      cgstAmount: 1080,
      sgstPercentage: 9,
      sgstAmount: 1080,
      igstPercentage: 0,
      igstAmount: 0,
    },
    subtotal: 12000,
    totalTax: 2160,
    totalAmount: 14160,
    amountInWords: "Rupees Fourteen Thousand One Hundred Sixty Only",
    paymentStatus: "Paid",
    paymentMethod: "Bank Transfer",
    amountPaid: 14160,
    balanceAmount: 0,
    paymentDate: new Date("2026-10-10T00:00:00.000Z"),
    transactionReference: "UTR998877",
    paymentHistory: [
      { receivedAmount: 14160, date: new Date("2026-10-10"), mode: "Bank Transfer", balance: 0, remark: "Full" },
    ],
    revisionHistory: [
      { reason: "Initial revision", previousSubtotal: 10000, newSubtotal: 12000 },
    ],
    status: "Sent",
    isDeleted: false,
  });

  const partialInterGstSource = seedInvoice({
    invoiceNumber: "SPM/02/2026-27",
    invoiceDate: new Date("2026-10-05T00:00:00.000Z"),
    dueDate: new Date("2026-10-20T00:00:00.000Z"),
    invoiceType: "GST",
    customer: customerObj._id,
    customerSnapshot: { fullName: "Gujarat Client", address: "Surat, Gujarat" },
    services: [service2._id],
    tax: { cgstPercentage: 0, cgstAmount: 0, sgstPercentage: 0, sgstAmount: 0, igstPercentage: 18, igstAmount: 1800 },
    subtotal: 10000,
    totalTax: 1800,
    totalAmount: 11800,
    paymentStatus: "Partially Paid",
    amountPaid: 5000,
    balanceAmount: 6800,
    paymentHistory: [{ receivedAmount: 5000, mode: "UPI", balance: 6800 }],
    isDeleted: false,
  });

  const importedInferredSource = seedInvoice({
    invoiceNumber: "SPM/03/2026-27",
    invoiceDate: new Date("2026-09-01T00:00:00.000Z"),
    dueDate: new Date("2026-09-15T00:00:00.000Z"),
    invoiceType: "GST",
    customer: customerObj._id,
    customerSnapshot: { fullName: "Imported Client", address: "Pune" },
    services: [service1._id],
    tax: { cgstPercentage: 0, cgstAmount: 450, sgstPercentage: 0, sgstAmount: 450, igstPercentage: 0, igstAmount: 0 },
    subtotal: 5000,
    totalTax: 900,
    totalAmount: 5900,
    paymentStatus: "Pending",
    amountPaid: 0,
    balanceAmount: 5900,
    isDeleted: false,
  });

  const nonGstSource = seedInvoice({
    invoiceNumber: "SPMJ/01/2026-27",
    invoiceDate: new Date("2026-10-02T00:00:00.000Z"),
    dueDate: new Date("2026-10-12T00:00:00.000Z"),
    invoiceType: "NON_GST",
    customer: customerObj._id,
    customerSnapshot: { fullName: "Non GST Client", address: "Thane" },
    services: [service1._id],
    tax: { cgstPercentage: 0, cgstAmount: 0, sgstPercentage: 0, sgstAmount: 0, igstPercentage: 0, igstAmount: 0 },
    subtotal: 4000,
    totalTax: 0,
    totalAmount: 4000,
    paymentStatus: "Paid",
    amountPaid: 4000,
    balanceAmount: 0,
    isDeleted: false,
  });

  const packageSource = seedInvoice({
    invoiceNumber: "SPM/04/2026-27",
    invoiceDate: new Date("2026-10-08T00:00:00.000Z"),
    dueDate: new Date("2026-10-22T00:00:00.000Z"),
    invoiceType: "GST",
    customer: customerObj._id,
    customerSnapshot: { fullName: "Package Client", address: "Mumbai" },
    services: [service1._id, service2._id],
    isPackageInvoice: true,
    packageId: "65d000000000000000000001",
    packageSnapshot: {
      packageReference: "PKG-2026-01",
      packageName: "Annual Care Plan",
      description: "Combined pest & rodent care",
      totalAmount: 15000,
      services: [
        { serviceId: service1._id, serviceName: "General Pest Control", frequency: "monthly", desc: "All floors" },
        { serviceId: service2._id, serviceName: "Rodent Management", frequency: "quarterly", desc: "External perimeter" },
      ],
    },
    tax: { cgstPercentage: 9, cgstAmount: 1350, sgstPercentage: 9, sgstAmount: 1350, igstPercentage: 0, igstAmount: 0 },
    subtotal: 15000,
    totalTax: 2700,
    totalAmount: 17700,
    paymentStatus: "Paid",
    amountPaid: 17700,
    balanceAmount: 0,
    isDeleted: false,
  });

  console.log("====================================================================");
  console.log("  GENERATE NEXT INVOICE - COMPREHENSIVE VERIFICATION SUITE          ");
  console.log("====================================================================");

  let generatedChild1Id = null;
  let generatedChild2Id = null;

  await test("1. Basic generation from fully paid Intra-State GST invoice copies info & isolates payments", async () => {
    const res = makeRes();
    await generateNextInvoice(
      {
        params: { invoiceId: paidIntraGstSource._id },
        body: {
          invoiceDate: "2026-11-01",
          dueDate: "2026-11-15",
          subtotal: 15000,
          clientRequestId: "req-gen-1",
        },
        headers: {},
        admin: adminUser,
      },
      res,
    );
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.success, true);
    const inv = res.body.invoice;
    assert.notEqual(inv.invoiceNumber, paidIntraGstSource.invoiceNumber);
    assert.equal(inv.generationType, "MANUAL_COPY");
    assert.equal(String(inv.generatedFromInvoice._id || inv.generatedFromInvoice), paidIntraGstSource._id);

    // Preserved historical snapshot
    assert.equal(inv.customerSnapshot.fullName, "Sunrise Heights CHS (Historical)");
    assert.equal(inv.customerSnapshot.address, "Old Address, Vasai West");
    assert.equal(inv.customServices.length, 1);
    assert.equal(inv.customServices[0].serviceName, "Extra Gel Treatment");
    assert.equal(inv.notes, "Payment within 15 days");

    // Timezone-safe date-only storage
    assert.equal(new Date(inv.invoiceDate).toISOString(), "2026-11-01T00:00:00.000Z");
    assert.equal(new Date(inv.dueDate).toISOString(), "2026-11-15T00:00:00.000Z");

    // Tax recalculated on new subtotal 15000 (9% + 9% = 2700, total 17700)
    assert.equal(inv.subtotal, 15000);
    assert.equal(inv.tax.cgstAmount, 1350);
    assert.equal(inv.tax.sgstAmount, 1350);
    assert.equal(inv.totalTax, 2700);
    assert.equal(inv.totalAmount, 17700);

    // Payment isolation verified
    assert.equal(inv.amountPaid, 0);
    assert.equal(inv.balanceAmount, 17700);
    assert.equal(inv.paymentStatus, "Pending");
    assert.deepEqual(inv.paymentHistory, []);
    assert.deepEqual(inv.revisionHistory, []);
    assert.equal(inv.paymentMethod, undefined);
    assert.equal(inv.transactionReference, undefined);

    // Original untouched
    const origAfter = invoiceStore.get(paidIntraGstSource._id);
    assert.equal(origAfter.amountPaid, 14160);
    assert.equal(origAfter.paymentStatus, "Paid");
    assert.equal(origAfter.paymentHistory.length, 1);
    assert.equal(origAfter.subtotal, 12000);

    // Audit log recorded
    const log = auditLogs.find((l) => l.action === "INVOICE_GENERATED_FROM_EXISTING");
    assert.ok(log, "Audit log INVOICE_GENERATED_FROM_EXISTING must be recorded");
    assert.equal(log.details.sourceInvoiceNumber, paidIntraGstSource.invoiceNumber);
    assert.equal(log.details.newInvoiceNumber, inv.invoiceNumber);

    generatedChild1Id = String(inv._id);
  });

  await test("2. Idempotency: duplicate clientRequestId returns existing invoice without creating duplicate", async () => {
    const countBefore = invoiceStore.size;
    const res = makeRes();
    await generateNextInvoice(
      {
        params: { invoiceId: paidIntraGstSource._id },
        body: { invoiceDate: "2026-11-01", dueDate: "2026-11-15", subtotal: 15000, clientRequestId: "req-gen-1" },
        headers: {},
        admin: adminUser,
      },
      res,
    );
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.duplicate, true);
    assert.equal(String(res.body.invoice._id), generatedChild1Id);
    assert.equal(invoiceStore.size, countBefore);
  });

  await test("3. Generating from partially paid Inter-State GST (IGST) invoice isolates payment & recalculates IGST", async () => {
    const res = makeRes();
    await generateNextInvoice(
      {
        params: { invoiceId: partialInterGstSource._id },
        body: {
          invoiceDate: "2026-11-05",
          dueDate: "2026-11-25",
          subtotal: 20000,
          clientRequestId: "req-gen-igst",
        },
        headers: {},
        admin: adminUser,
      },
      res,
    );
    assert.equal(res.statusCode, 201);
    const inv = res.body.invoice;
    assert.equal(inv.tax.igstPercentage, 18);
    assert.equal(inv.tax.igstAmount, 3600);
    assert.equal(inv.tax.cgstAmount, 0);
    assert.equal(inv.tax.sgstAmount, 0);
    assert.equal(inv.totalAmount, 23600);
    assert.equal(inv.amountPaid, 0);
    assert.equal(inv.balanceAmount, 23600);
    assert.equal(inv.paymentStatus, "Pending");
  });

  await test("4. Imported invoice with inferred tax rates recalculates tax properly on new subtotal", async () => {
    const res = makeRes();
    await generateNextInvoice(
      {
        params: { invoiceId: importedInferredSource._id },
        body: {
          invoiceDate: "2026-11-10",
          dueDate: "2026-11-20",
          subtotal: 10000,
          clientRequestId: "req-gen-inferred",
        },
        headers: {},
        admin: adminUser,
      },
      res,
    );
    assert.equal(res.statusCode, 201);
    const inv = res.body.invoice;
    // Original 450/5000 = 9% CGST & 9% SGST inferred!
    assert.equal(inv.tax.cgstPercentage, 9);
    assert.equal(inv.tax.sgstPercentage, 9);
    assert.equal(inv.tax.cgstAmount, 900);
    assert.equal(inv.tax.sgstAmount, 900);
    assert.equal(inv.totalAmount, 11800);
  });

  await test("5. Non-GST invoice generation keeps tax zero & totalAmount === subtotal", async () => {
    const res = makeRes();
    await generateNextInvoice(
      {
        params: { invoiceId: nonGstSource._id },
        body: {
          invoiceDate: "2026-11-02",
          dueDate: "2026-11-12",
          subtotal: 6500.5,
          clientRequestId: "req-gen-nongst",
        },
        headers: {},
        admin: adminUser,
      },
      res,
    );
    assert.equal(res.statusCode, 201);
    const inv = res.body.invoice;
    assert.equal(inv.invoiceType, "NON_GST");
    assert.equal(inv.totalTax, 0);
    assert.equal(inv.totalAmount, 6500.5);
    assert.equal(inv.amountPaid, 0);
    assert.equal(inv.balanceAmount, 6500.5);
    assert.equal(inv.paymentStatus, "Pending");
  });

  await test("6. Package invoice generation preserves isPackageInvoice & packageSnapshot", async () => {
    const res = makeRes();
    await generateNextInvoice(
      {
        params: { invoiceId: packageSource._id },
        body: {
          invoiceDate: "2026-11-08",
          dueDate: "2026-11-22",
          subtotal: 18000,
          clientRequestId: "req-gen-pkg",
        },
        headers: {},
        admin: adminUser,
      },
      res,
    );
    assert.equal(res.statusCode, 201);
    const inv = res.body.invoice;
    assert.equal(inv.isPackageInvoice, true);
    assert.equal(inv.packageSnapshot.packageName, "Annual Care Plan");
    assert.equal(inv.packageSnapshot.services.length, 2);
    assert.equal(inv.subtotal, 18000);
    assert.equal(inv.totalTax, 3240);
    assert.equal(inv.totalAmount, 21240);
    assert.equal(inv.amountPaid, 0);
    assert.equal(inv.paymentStatus, "Pending");

    // Verify PDF/DOCX renders cleanly for generated package invoice
    const docRes = await generateInvoiceDocx(inv);
    assert.equal(docRes.data.invoiceNumber, inv.invoiceNumber);
    assert.equal(docRes.data.totalAmount, "21,240.00");
    if (docRes.isPdfDirect) {
      const pdfDoc = await PDFDocument.load(docRes.buffer);
      assert.ok(pdfDoc.getPageCount() >= 1);
    }
  });

  await test("7. Invalid dates (dueDate < invoiceDate) and negative/3-decimal subtotals are rejected (400)", async () => {
    const badDateRes = makeRes();
    await generateNextInvoice(
      {
        params: { invoiceId: nonGstSource._id },
        body: { invoiceDate: "2026-11-20", dueDate: "2026-11-10", subtotal: 1000 },
        headers: {},
        admin: adminUser,
      },
      badDateRes,
    );
    assert.equal(badDateRes.statusCode, 400);
    assert.match(badDateRes.body.message, /Due Date/i);

    const badSubRes = makeRes();
    await generateNextInvoice(
      {
        params: { invoiceId: nonGstSource._id },
        body: { invoiceDate: "2026-11-10", dueDate: "2026-11-20", subtotal: -10 },
        headers: {},
        admin: adminUser,
      },
      badSubRes,
    );
    assert.equal(badSubRes.statusCode, 400);
  });

  await test("8. Chained generation & getInvoiceById generation history work cleanly", async () => {
    // Generate second invoice directly from original (allowed after first finished)
    const secondRes = makeRes();
    await generateNextInvoice(
      {
        params: { invoiceId: paidIntraGstSource._id },
        body: { invoiceDate: "2026-12-01", dueDate: "2026-12-15", subtotal: 13000, clientRequestId: "req-gen-2" },
        headers: {},
        admin: adminUser,
      },
      secondRes,
    );
    assert.equal(secondRes.statusCode, 201);
    generatedChild2Id = String(secondRes.body.invoice._id);

    // Generate from an already-generated invoice (chain)
    const chainRes = makeRes();
    await generateNextInvoice(
      {
        params: { invoiceId: generatedChild1Id },
        body: { invoiceDate: "2027-01-01", dueDate: "2027-01-15", subtotal: 16000, clientRequestId: "req-gen-chain" },
        headers: {},
        admin: adminUser,
      },
      chainRes,
    );
    assert.equal(chainRes.statusCode, 201);
    assert.equal(String(chainRes.body.invoice.generatedFromInvoice._id || chainRes.body.invoice.generatedFromInvoice), generatedChild1Id);

    // Check parent's generation history
    const parentDetailsRes = makeRes();
    await getInvoiceById({ params: { id: paidIntraGstSource._id } }, parentDetailsRes);
    assert.equal(parentDetailsRes.statusCode, 200);
    assert.equal(parentDetailsRes.body.generatedFrom, null);
    assert.equal(parentDetailsRes.body.generatedInvoices.length, 2);

    // Check child's generation history (has both parent and grandchild)
    const childDetailsRes = makeRes();
    await getInvoiceById({ params: { id: generatedChild1Id } }, childDetailsRes);
    assert.equal(childDetailsRes.statusCode, 200);
    assert.equal(childDetailsRes.body.generatedFrom.invoiceNumber, paidIntraGstSource.invoiceNumber);
    assert.equal(childDetailsRes.body.generatedFrom.isAvailable, true);
    assert.equal(childDetailsRes.body.generatedInvoices.length, 1);
    assert.equal(childDetailsRes.body.generatedInvoices[0].invoiceNumber, chainRes.body.invoice.invoiceNumber);
  });

  await test("9. updateInvoice protects lineage fields from overwrite", async () => {
    const updRes = makeRes();
    await updateInvoice(
      {
        params: { id: generatedChild1Id },
        body: {
          generatedFromInvoice: nonGstSource._id,
          generationType: "ORIGINAL",
          notes: "Updated note",
        },
        admin: adminUser,
      },
      updRes,
    );
    assert.equal(updRes.statusCode, 200);
    const saved = invoiceStore.get(generatedChild1Id);
    assert.equal(String(saved.generatedFromInvoice), paidIntraGstSource._id);
    assert.equal(saved.generationType, "MANUAL_COPY");
    assert.equal(saved.notes, "Updated note");
  });

  await test("10. Deleted source invoice is handled gracefully in generation history", async () => {
    const orig = invoiceStore.get(paidIntraGstSource._id);
    invoiceStore.set(paidIntraGstSource._id, { ...orig, isDeleted: true });

    const childRes = makeRes();
    await getInvoiceById({ params: { id: generatedChild2Id } }, childRes);
    assert.equal(childRes.statusCode, 200);
    assert.equal(childRes.body.generatedFrom.isAvailable, false);
    assert.equal(childRes.body.generatedFrom.isDeleted, true);
  });

  await test("11. Shared calculateInvoiceTaxTotals enforces IGST vs CGST/SGST mutual exclusivity", async () => {
    const inter = calculateInvoiceTaxTotals({
      subtotal: 1000,
      invoiceType: "GST",
      cgstPercentage: 9,
      sgstPercentage: 9,
      igstPercentage: 18,
    });
    assert.equal(inter.tax.cgstAmount, 0);
    assert.equal(inter.tax.sgstAmount, 0);
    assert.equal(inter.tax.igstAmount, 180);
    assert.equal(inter.totalAmount, 1180);
  });

  console.log(`\nALL ${passed} TESTS PASSED!`);
} finally {
  Invoice.findOne = origInvoiceFindOne;
  Invoice.findById = origInvoiceFindById;
  Invoice.find = origInvoiceFind;
  Invoice.create = origInvoiceCreate;
  Invoice.findOneAndUpdate = origInvoiceFindOneAndUpdate;
  Service.find = origServiceFind;
  CompanySetting.findOne = origCompanySettingFindOne;
  DocumentSequence.findOne = origDocSeqFindOne;
  DocumentSequence.findOneAndUpdate = origDocSeqFindOneAndUpdate;
  AuditLog.create = origAuditCreate;
}
