import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import { EventEmitter } from "node:events";
import mongoose from "mongoose";

import packageRoutes from "../routes/packageRoute.js";
import invoiceRoutes from "../routes/invoiceRoute.js";
import { isTxnUnsupportedError } from "../controller/packageController.js";
import Package from "../model/packageModel.js";
import Service from "../model/serviceModel.js";
import Customer from "../model/customerModel.js";
import Employee from "../model/employeeModel.js";
import Invoice from "../model/invoiceModel.js";
import CompanySetting from "../model/companySettingModel.js";
import DocumentSequence from "../model/documentSequenceModel.js";
import AuditLog from "../model/auditLogModel.js";
import { generateInvoiceDocx } from "../utils/docGenerator.js";
import { convertDocxToPdf } from "../utils/docxToPdf.js";

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  ✅ PASS: ${name}`);
}

const makeExpressInvoker = (app, getUser) => {
  return (url, method = "GET", body = undefined) =>
    new Promise((resolve, reject) => {
      const req = new EventEmitter();
      req.method = method;
      req.url = url;
      req.originalUrl = url;
      req.headers = { "content-type": "application/json" };
      req.body = body !== undefined ? JSON.parse(JSON.stringify(body)) : {};
      req.params = {};
      req.query = {};
      req.socket = { remoteAddress: "127.0.0.1" };
      req.connection = req.socket;

      const user = getUser();
      req.admin = user;
      req.user = user;
      req.userRole = user.role;

      const res = {
        statusCode: 200,
        headers: {},
        setHeader(k, v) {
          this.headers[k.toLowerCase()] = v;
        },
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(data) {
          resolve({ status: this.statusCode, data });
          return this;
        },
        send(data) {
          resolve({ status: this.statusCode, data });
          return this;
        },
      };

      app.handle(req, res, (err) => {
        if (err) reject(err);
        else resolve({ status: res.statusCode, data: null });
      });
    });
};

const makeQuery = (resolveFn) => {
  const q = {
    populate() {
      return q;
    },
    select() {
      return q;
    },
    sort() {
      return q;
    },
    skip() {
      return q;
    },
    limit() {
      return q;
    },
    session() {
      return q;
    },
    then(onFulfilled, onRejected) {
      return Promise.resolve(resolveFn(q)).then(onFulfilled, onRejected);
    },
  };
  return q;
};

console.log("================================================================================");
console.log("  BUG FIX & INVOICE AMOUNT EDITING END-TO-END VERIFICATION SUITE                ");
console.log("================================================================================\n");

await test("1. MongoDB connection configuration enforces retryWrites=false and preserves DB/params", async () => {
  const envExamplePath = path.resolve(process.cwd(), "server", ".env.example");
  const envExampleContent = fs.readFileSync(envExamplePath, "utf8");
  const exampleMongoLine = envExampleContent
    .split(/\r?\n/)
    .find((line) => line.startsWith("MONGO_URI="));
  assert.ok(exampleMongoLine, "MONGO_URI exists in server/.env.example");
  assert.ok(
    exampleMongoLine.includes("retryWrites=false"),
    "retryWrites=false documented in server/.env.example",
  );

  const envPath = path.resolve(process.cwd(), "server", ".env");
  if (fs.existsSync(envPath)) {
    const envContent = fs.readFileSync(envPath, "utf8");
    const mongoLine = envContent
      .split(/\r?\n/)
      .find((line) => line.startsWith("MONGO_URI="));
    assert.ok(mongoLine, "MONGO_URI exists in server/.env");
    assert.ok(mongoLine.includes("/crm_samarth?"), "Existing database name crm_samarth preserved");
    assert.ok(mongoLine.includes("retryWrites=false"), "retryWrites=false configured in MONGO_URI");
    assert.ok(mongoLine.includes("ssl=true"), "Existing ssl=true preserved");
    assert.ok(mongoLine.includes("replicaSet="), "Existing replicaSet preserved");
    assert.ok(mongoLine.includes("authSource=admin"), "Existing authSource=admin preserved");
  }

  const indexJsPath = path.resolve(process.cwd(), "server", "index.js");
  const indexContent = fs.readFileSync(indexJsPath, "utf8");
  assert.ok(
    indexContent.includes("retryWrites: false"),
    "server/index.js includes fallback retryWrites: false option",
  );
});

await test("2. isTxnUnsupportedError detects MongoDB driver v7 wrapped retryable-writes IllegalOperation errors", async () => {
  const wrappedDriverErr = new Error(
    "This MongoDB deployment does not support retryable writes. Please add retryWrites=false to your connection string.",
  );
  wrappedDriverErr.code = undefined;
  wrappedDriverErr.originalError = {
    code: 20,
    codeName: "IllegalOperation",
    message: "Transaction numbers are only allowed on a replica set member or mongos",
  };
  assert.equal(isTxnUnsupportedError(wrappedDriverErr), true);

  const directMsgErr = new Error(
    "This MongoDB deployment does not support retryable writes. Please add retryWrites=false to your connection string.",
  );
  assert.equal(isTxnUnsupportedError(directMsgErr), true);

  const validationErr = new Error("Package name is required");
  validationErr.code = 121;
  assert.equal(isTxnUnsupportedError(validationErr), false);
});

await test("3. Package creation: single service, multiple frequencies, txn fallback, and compensating rollback", async () => {
  const orig = {
    startSession: mongoose.startSession,
    seqFindOneAndUpdate: DocumentSequence.findOneAndUpdate,
    custFindById: Customer.findById,
    empFindById: Employee.findById,
    compFindOne: CompanySetting.findOne,
    srvSave: Service.prototype.save,
    srvPopulate: Service.prototype.populate,
    srvFindById: Service.findById,
    srvUpdateMany: Service.updateMany,
    srvDeleteMany: Service.deleteMany,
    srvBulkWrite: Service.bulkWrite,
    pkgSave: Package.prototype.save,
    pkgFindById: Package.findById,
    pkgDeleteOne: Package.deleteOne,
    invFind: Invoice.find,
    auditCreate: AuditLog.create,
  };

  const customerId = new mongoose.Types.ObjectId();
  const employeeId = new mongoose.Types.ObjectId();
  const customerDoc = {
    _id: customerId,
    fullName: "Horizon Tech Park",
    companyName: "Horizon Tech Park Pvt Ltd",
    phone: "9811223344",
    address: "Baner Road, Pune",
    email: "facilities@horizontech.example",
    gstNumber: "27AAACH1111A1Z2",
    contactPerson: "Vikram Joshi",
    jobNo: "H/01",
  };

  const servicesStore = new Map();
  const packagesStore = new Map();
  const counters = { PACKAGE: 0, ONE_TIME_JOB: 0 };

  const hydratePkg = (raw) => {
    if (!raw) return null;
    const obj = JSON.parse(JSON.stringify(raw));
    obj.customer = customerDoc;
    obj.services = (obj.services || [])
      .map((sid) => servicesStore.get(String(sid)))
      .filter(Boolean);
    obj.toObject = () => ({ ...obj });
    return obj;
  };

  // Simulate driver throwing wrapped IllegalOperation on first write inside transaction
  mongoose.startSession = async () => ({
    startTransaction() {},
    async commitTransaction() {},
    async abortTransaction() {},
    async endSession() {},
  });

  let forceRetryableTxnErrorOnSession = true;
  let failOnServiceCallNumber = null;
  let serviceSaveCallCount = 0;
  let forcePackageSaveFail = false;

  CompanySetting.findOne = async () => ({ numberingYear: 2026 });
  DocumentSequence.findOneAndUpdate = async ({ documentType }, _upd, opts) => {
    if (forceRetryableTxnErrorOnSession && opts?.session) {
      const e = new Error(
        "This MongoDB deployment does not support retryable writes. Please add retryWrites=false to your connection string.",
      );
      e.originalError = { code: 20, codeName: "IllegalOperation" };
      throw e;
    }
    counters[documentType] = (counters[documentType] || 0) + 1;
    return { documentType, year: 2026, seq: counters[documentType] };
  };
  Customer.findById = async (id) =>
    String(id) === String(customerId) ? customerDoc : null;
  Employee.findById = async (id) =>
    String(id) === String(employeeId)
      ? { _id: employeeId, fullName: "Amit Deshmukh", role: "technician" }
      : null;

  Service.prototype.save = async function (opts) {
    if (opts?.session && forceRetryableTxnErrorOnSession) {
      const e = new Error(
        "This MongoDB deployment does not support retryable writes. Please add retryWrites=false to your connection string.",
      );
      e.originalError = { code: 20, codeName: "IllegalOperation" };
      throw e;
    }
    serviceSaveCallCount++;
    if (failOnServiceCallNumber && serviceSaveCallCount === failOnServiceCallNumber) {
      throw new Error("Simulated mid-batch service write failure");
    }
    const obj = this.toObject();
    servicesStore.set(String(obj._id), obj);
    return this;
  };
  Service.prototype.populate = async function () {
    return this;
  };
  Service.findById = async (id) => servicesStore.get(String(id)) || null;
  Service.updateMany = async () => ({ modifiedCount: 0 });
  Service.bulkWrite = async () => ({ modifiedCount: 0 });
  Service.deleteMany = async (filter) => {
    let deleted = 0;
    const idSet = new Set((filter?._id?.$in || []).map(String));
    for (const [k, v] of servicesStore.entries()) {
      if (idSet.has(k) && (!filter.packageId || String(v.packageId) === String(filter.packageId))) {
        servicesStore.delete(k);
        deleted++;
      }
    }
    return { deletedCount: deleted };
  };

  Package.prototype.save = async function () {
    if (forcePackageSaveFail) {
      throw new Error("Simulated package save failure");
    }
    const obj = this.toObject();
    packagesStore.set(String(obj._id), obj);
    return this;
  };
  Package.findById = (id) => makeQuery(() => hydratePkg(packagesStore.get(String(id))));
  Package.deleteOne = async ({ _id }) => {
    packagesStore.delete(String(_id));
    return { deletedCount: 1 };
  };
  Invoice.find = () => makeQuery(() => []);
  AuditLog.create = async () => ({});

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.admin = { _id: new mongoose.Types.ObjectId(), role: "admin", name: "Admin" };
    req.user = req.admin;
    req.userRole = "admin";
    next();
  });
  app.use("/api/packages", packageRoutes);
  const invoke = makeExpressInvoker(app, () => ({
    _id: new mongoose.Types.ObjectId(),
    role: "admin",
    name: "Admin",
  }));

  try {
    // A. Create package with 1 service (triggers txn fallback -> non-transactional path succeeds)
    const singleRes = await invoke("/api/packages/create", "POST", {
      packageName: "Single Service AMC",
      customer: customerId,
      totalAmount: 12000,
      startDate: "2026-06-01",
      services: [
        {
          serviceName: "General Disinfestation",
          frequency: "quarterly",
          serviceDate: "2026-06-01",
          amount: 12000,
          employee: employeeId,
        },
      ],
    });
    assert.equal(singleRes.status, 201);
    assert.equal(singleRes.data.package.services.length, 1);
    assert.equal(String(singleRes.data.package.customer._id), String(customerId));
    assert.equal(
      String(singleRes.data.package.services[0].packageId),
      String(singleRes.data.package._id),
    );

    // B. Create package with multiple services & different frequencies (monthly, yearly-3-services, one-time)
    const multiRes = await invoke("/api/packages/create", "POST", {
      packageName: "Multi-Frequency Commercial Package",
      customer: customerId,
      totalAmount: 48000,
      startDate: "2026-06-01",
      services: [
        { serviceName: "Rodent Control", frequency: "monthly", serviceDate: "2026-06-01", amount: 18000 },
        { serviceName: "Cockroach Gel", frequency: "yearly-3-services", serviceDate: "2026-06-05", amount: 15000 },
        { serviceName: "Sanitization Fogging", frequency: "one-time", serviceDate: "2026-06-10", amount: 15000 },
      ],
    });
    assert.equal(multiRes.status, 201);
    assert.equal(multiRes.data.package.services.length, 3);
    const otj = multiRes.data.package.services.find((s) => s.frequency === "one-time");
    assert.ok(otj.jobNo.startsWith("Job No/2026/"), "One-time service in package retains Job No numbering");
    for (const srv of multiRes.data.package.services) {
      assert.equal(String(srv.packageId), String(multiRes.data.package._id));
      assert.equal(String(srv.customer), String(customerId));
    }

    // C. Compensating rollback when 2nd service write fails -> 0 orphaned services & 0 incomplete packages
    const countServicesBeforeFail = servicesStore.size;
    const countPackagesBeforeFail = packagesStore.size;
    serviceSaveCallCount = 0;
    failOnServiceCallNumber = 2;

    const failMidRes = await invoke("/api/packages/create", "POST", {
      packageName: "Rollback Test Package",
      customer: customerId,
      totalAmount: 25000,
      startDate: "2026-06-01",
      services: [
        { serviceName: "Service One", frequency: "monthly", serviceDate: "2026-06-01" },
        { serviceName: "Service Two", frequency: "quarterly", serviceDate: "2026-06-01" },
      ],
    });
    assert.equal(failMidRes.status, 500);
    assert.equal(servicesStore.size, countServicesBeforeFail, "Service #1 rolled back cleanly");
    assert.equal(packagesStore.size, countPackagesBeforeFail, "No incomplete package left behind");

    // D. Compensating rollback when Package.save fails after all services created
    failOnServiceCallNumber = null;
    forcePackageSaveFail = true;
    const failPkgSaveRes = await invoke("/api/packages/create", "POST", {
      packageName: "Package Save Fail Test",
      customer: customerId,
      totalAmount: 10000,
      startDate: "2026-06-01",
      services: [
        { serviceName: "Termite Control", frequency: "yearly", serviceDate: "2026-06-01" },
      ],
    });
    assert.equal(failPkgSaveRes.status, 500);
    assert.equal(servicesStore.size, countServicesBeforeFail, "Orphaned services deleted when pkg save failed");
    assert.equal(packagesStore.size, countPackagesBeforeFail);
  } finally {
    mongoose.startSession = orig.startSession;
    DocumentSequence.findOneAndUpdate = orig.seqFindOneAndUpdate;
    Customer.findById = orig.custFindById;
    Employee.findById = orig.empFindById;
    CompanySetting.findOne = orig.compFindOne;
    Service.prototype.save = orig.srvSave;
    Service.prototype.populate = orig.srvPopulate;
    Service.findById = orig.srvFindById;
    Service.updateMany = orig.srvUpdateMany;
    Service.bulkWrite = orig.srvBulkWrite;
    Service.deleteMany = orig.srvDeleteMany;
    Package.prototype.save = orig.pkgSave;
    Package.findById = orig.pkgFindById;
    Package.deleteOne = orig.pkgDeleteOne;
    Invoice.find = orig.invFind;
    AuditLog.create = orig.auditCreate;
  }
});

await test("4. Invoice amount editing: GST (Intra/Inter), Non-GST, Package Invoice, Payment Integrity, Validation & PDF", async () => {
  const orig = {
    invFindOne: Invoice.findOne,
    invFindOneAndUpdate: Invoice.findOneAndUpdate,
    auditCreate: AuditLog.create,
    compFindOne: CompanySetting.findOne,
  };

  const customerId = new mongoose.Types.ObjectId();
  const packageId = new mongoose.Types.ObjectId();
  const serviceId = new mongoose.Types.ObjectId();
  const customerDoc = {
    _id: customerId,
    fullName: "Apex Towers Pvt Ltd",
    companyName: "Apex Towers Pvt Ltd",
    address: "Andheri East, Mumbai",
    phone: "9820011223",
    email: "accounts@apextowers.example",
    gstNumber: "27AAAAA0000A1Z5",
  };

  const invoicesMap = new Map();
  const normalGstId = new mongoose.Types.ObjectId();
  const normalNonGstId = new mongoose.Types.ObjectId();
  const pkgInvId = new mongoose.Types.ObjectId();
  const importedGstId = new mongoose.Types.ObjectId();

  invoicesMap.set(String(normalGstId), {
    _id: normalGstId,
    invoiceNumber: "SPM/01/2026-27",
    invoiceDate: new Date("2026-06-01"),
    invoiceType: "GST",
    customer: customerId,
    customerSnapshot: { fullName: "Apex Towers Pvt Ltd", address: "Andheri East, Mumbai" },
    services: [serviceId],
    gstNumber: "27AAAAA0000A1Z5",
    hsnCode: "998531",
    sacCode: "9985",
    premisesTreated: "Apex Tower A",
    treatmentType: "Termite Control",
    subtotal: 5000,
    tax: { cgstPercentage: 9, cgstAmount: 450, sgstPercentage: 9, sgstAmount: 450, igstPercentage: 0, igstAmount: 0 },
    totalTax: 900,
    totalAmount: 5900,
    amountInWords: "Rupees Five Thousand Nine Hundred Only",
    paymentStatus: "Paid",
    amountPaid: 5900,
    balanceAmount: 0,
    status: "Generated",
    isDeleted: false,
    paymentHistory: [],
    revisionHistory: [],
  });

  invoicesMap.set(String(normalNonGstId), {
    _id: normalNonGstId,
    invoiceNumber: "SPMJ/01/2026-27",
    invoiceDate: new Date("2026-06-01"),
    invoiceType: "NON_GST",
    customer: customerId,
    customerSnapshot: { fullName: "Apex Towers Pvt Ltd", address: "Andheri East, Mumbai" },
    services: [serviceId],
    premisesTreated: "Apex Tower A",
    treatmentType: "Cockroach Control",
    subtotal: 4000,
    tax: { cgstPercentage: 0, cgstAmount: 0, sgstPercentage: 0, sgstAmount: 0, igstPercentage: 0, igstAmount: 0 },
    totalTax: 0,
    totalAmount: 4000,
    amountInWords: "Rupees Four Thousand Only",
    paymentStatus: "Pending",
    amountPaid: 0,
    balanceAmount: 4000,
    status: "Generated",
    isDeleted: false,
    paymentHistory: [],
    revisionHistory: [],
  });

  invoicesMap.set(String(pkgInvId), {
    _id: pkgInvId,
    invoiceNumber: "SPM/02/2026-27",
    invoiceDate: new Date("2026-06-02"),
    invoiceType: "GST",
    customer: customerId,
    customerSnapshot: { fullName: "Apex Towers Pvt Ltd", address: "Andheri East, Mumbai" },
    services: [serviceId],
    packageId,
    isPackageInvoice: true,
    packageSnapshot: {
      packageReference: "SPM/PKG/2026/01",
      packageName: "Annual Pest Shield",
      description: "Full building AMC",
      totalAmount: 20000,
      services: [
        { serviceId, serviceName: "Rodent Control", frequency: "monthly", address: "Andheri East, Mumbai" },
      ],
    },
    subtotal: 20000,
    tax: { cgstPercentage: 9, cgstAmount: 1800, sgstPercentage: 9, sgstAmount: 1800, igstPercentage: 0, igstAmount: 0 },
    totalTax: 3600,
    totalAmount: 23600,
    amountInWords: "Rupees Twenty Three Thousand Six Hundred Only",
    paymentStatus: "Partially Paid",
    amountPaid: 10000,
    balanceAmount: 13600,
    status: "Sent",
    isDeleted: false,
    paymentHistory: [{ receivedAmount: 10000, mode: "Bank Transfer" }],
    revisionHistory: [],
  });

  // Imported GST invoice with amounts populated but percentages defaulting to 0
  invoicesMap.set(String(importedGstId), {
    _id: importedGstId,
    invoiceNumber: "SPM/03/2026-27",
    invoiceDate: new Date("2026-06-03"),
    invoiceType: "GST",
    customer: customerId,
    subtotal: 10000,
    tax: { cgstPercentage: 0, cgstAmount: 900, sgstPercentage: 0, sgstAmount: 900, igstPercentage: 0, igstAmount: 0 },
    totalTax: 1800,
    totalAmount: 11800,
    amountInWords: "Rupees Eleven Thousand Eight Hundred Only",
    paymentStatus: "Pending",
    amountPaid: 0,
    balanceAmount: 11800,
    status: "Generated",
    isDeleted: false,
    paymentHistory: [],
    revisionHistory: [],
  });

  Invoice.findOne = async (query) => {
    if (query?._id) {
      const doc = invoicesMap.get(String(query._id));
      if (!doc || (query.isDeleted === false && doc.isDeleted)) return null;
      return JSON.parse(JSON.stringify(doc));
    }
    return null;
  };

  Invoice.findOneAndUpdate = (query, updateObj) => {
    const existing = invoicesMap.get(String(query._id));
    if (!existing) return makeQuery(() => null);
    const updated = {
      ...existing,
      ...(updateObj.$set || {}),
    };
    if (updateObj.$push?.revisionHistory) {
      updated.revisionHistory = [
        ...(existing.revisionHistory || []),
        updateObj.$push.revisionHistory,
      ];
    }
    invoicesMap.set(String(query._id), updated);
    const populated = {
      ...updated,
      customer: customerDoc,
      services: [{ _id: serviceId, serviceName: "Termite Control", amount: 5000 }],
    };
    return makeQuery(() => populated);
  };

  const recordedAudits = [];
  AuditLog.create = async (entry) => {
    recordedAudits.push(entry);
    return entry;
  };
  CompanySetting.findOne = async () => ({
    companyName: "Samarth Pest Management",
    companyTaxId: "27BDMPM1204J1ZL",
  });

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.admin = { _id: new mongoose.Types.ObjectId(), role: "admin", name: "Admin" };
    req.user = req.admin;
    req.userRole = "admin";
    next();
  });
  app.use("/api/invoices", invoiceRoutes);
  const invoke = makeExpressInvoker(app, () => ({
    _id: new mongoose.Types.ObjectId(),
    role: "admin",
    name: "Admin",
  }));

  try {
    // A. Edit normal GST invoice amount: 5000 -> 10000 (Paid 5900 -> total 11800, balance 5900, status Partially Paid)
    const gstEditRes = await invoke(`/api/invoices/${normalGstId}`, "PUT", {
      subtotal: 10000,
      invoiceType: "GST",
      cgstPercentage: 9,
      sgstPercentage: 9,
      igstPercentage: 0,
      amountPaid: 5900,
    });
    assert.equal(gstEditRes.status, 200);
    const editedGst = gstEditRes.data.invoice;
    assert.equal(editedGst.invoiceNumber, "SPM/01/2026-27", "Invoice number preserved");
    assert.equal(editedGst.subtotal, 10000);
    assert.equal(editedGst.tax.cgstAmount, 900);
    assert.equal(editedGst.tax.sgstAmount, 900);
    assert.equal(editedGst.tax.igstAmount, 0);
    assert.equal(editedGst.totalTax, 1800);
    assert.equal(editedGst.totalAmount, 11800);
    assert.equal(editedGst.balanceAmount, 5900);
    assert.equal(editedGst.paymentStatus, "Partially Paid", "Auto-transitioned from Paid to Partially Paid");
    assert.equal(editedGst.amountInWords, "Rupees Eleven Thousand Eight Hundred Only");
    assert.equal(editedGst.revisionHistory.length, 1);
    assert.equal(editedGst.revisionHistory[0].previousTotalAmount, 5900);
    assert.equal(editedGst.revisionHistory[0].newTotalAmount, 11800);

    // B. Switch to Inter-State IGST 18%
    const igstEditRes = await invoke(`/api/invoices/${normalGstId}`, "PUT", {
      subtotal: 15000,
      invoiceType: "GST",
      cgstPercentage: 0,
      sgstPercentage: 0,
      igstPercentage: 18,
    });
    assert.equal(igstEditRes.status, 200);
    assert.equal(igstEditRes.data.invoice.tax.igstAmount, 2700);
    assert.equal(igstEditRes.data.invoice.tax.cgstAmount, 0);
    assert.equal(igstEditRes.data.invoice.totalAmount, 17700);
    assert.equal(igstEditRes.data.invoice.balanceAmount, 11800);

    // C. Edit Non-GST invoice amount: 4000 -> 6500
    const nonGstRes = await invoke(`/api/invoices/${normalNonGstId}`, "PUT", {
      subtotal: 6500,
      invoiceType: "NON_GST",
    });
    assert.equal(nonGstRes.status, 200);
    assert.equal(nonGstRes.data.invoice.subtotal, 6500);
    assert.equal(nonGstRes.data.invoice.totalTax, 0);
    assert.equal(nonGstRes.data.invoice.totalAmount, 6500);
    assert.equal(nonGstRes.data.invoice.balanceAmount, 6500);
    assert.equal(nonGstRes.data.invoice.amountInWords, "Rupees Six Thousand Five Hundred Only");

    // D. Edit Package Invoice amount: 20000 -> 25000 (preserves packageId, isPackageInvoice, packageSnapshot, paymentHistory)
    const pkgInvRes = await invoke(`/api/invoices/${pkgInvId}`, "PUT", {
      subtotal: 25000,
      invoiceType: "GST",
      cgstPercentage: 9,
      sgstPercentage: 9,
      igstPercentage: 0,
    });
    assert.equal(pkgInvRes.status, 200);
    const editedPkgInv = pkgInvRes.data.invoice;
    assert.equal(editedPkgInv.isPackageInvoice, true);
    assert.equal(String(editedPkgInv.packageId), String(packageId));
    assert.equal(editedPkgInv.packageSnapshot.packageReference, "SPM/PKG/2026/01");
    assert.equal(editedPkgInv.paymentHistory.length, 1);
    assert.equal(editedPkgInv.subtotal, 25000);
    assert.equal(editedPkgInv.totalTax, 4500);
    assert.equal(editedPkgInv.totalAmount, 29500);
    assert.equal(editedPkgInv.amountPaid, 10000);
    assert.equal(editedPkgInv.balanceAmount, 19500);

    // E. Imported GST invoice infers existing 9%+9% when only subtotal is sent
    const importedRes = await invoke(`/api/invoices/${importedGstId}`, "PUT", {
      subtotal: 20000,
    });
    assert.equal(importedRes.status, 200);
    assert.equal(importedRes.data.invoice.tax.cgstPercentage, 9);
    assert.equal(importedRes.data.invoice.tax.sgstPercentage, 9);
    assert.equal(importedRes.data.invoice.totalTax, 3600);
    assert.equal(importedRes.data.invoice.totalAmount, 23600);

    // F. Over-collection protection: reject lowering package invoice total below collected ₹10,000
    const overCollectedRes = await invoke(`/api/invoices/${pkgInvId}`, "PUT", {
      subtotal: 5000, // with 18% GST = 5900 < 10000 collected
      invoiceType: "GST",
      cgstPercentage: 9,
      sgstPercentage: 9,
    });
    assert.equal(overCollectedRes.status, 400);
    assert.ok(overCollectedRes.data.message.includes("cannot be less than"));

    // G. Validation rejections: negative subtotal, invalid subtotal, invalid rate
    const negRes = await invoke(`/api/invoices/${normalNonGstId}`, "PUT", { subtotal: -100 });
    assert.equal(negRes.status, 400);
    const nanRes = await invoke(`/api/invoices/${normalNonGstId}`, "PUT", { subtotal: "abc" });
    assert.equal(nanRes.status, 400);
    const badRateRes = await invoke(`/api/invoices/${normalGstId}`, "PUT", { cgstPercentage: 150 });
    assert.equal(badRateRes.status, 400);

    // H. Audit trail recorded for amendments
    assert.ok(
      recordedAudits.some((a) => a.action === "INVOICE_AMOUNT_AMENDED"),
      "AuditLog recorded INVOICE_AMOUNT_AMENDED",
    );

    // I. PDF & DOCX generation reflects updated amounts for GST, Non-GST, and Package invoices
    const gstDocxRes = await generateInvoiceDocx(editedGst);
    assert.equal(gstDocxRes.data.subtotal, "10,000.00");
    assert.equal(gstDocxRes.data.totalTax, "1,800.00");
    assert.equal(gstDocxRes.data.totalAmount, "11,800.00");
    assert.equal(gstDocxRes.data.amountInWords, "Rupees Eleven Thousand Eight Hundred Only");
    const gstPdfBuf = gstDocxRes.isPdfDirect
      ? gstDocxRes.buffer
      : await convertDocxToPdf(gstDocxRes.buffer);
    assert.ok(Buffer.isBuffer(gstPdfBuf) && gstPdfBuf.slice(0, 4).toString() === "%PDF");

    const pkgDocxRes = await generateInvoiceDocx(editedPkgInv);
    assert.equal(pkgDocxRes.data.subtotal, "25,000.00");
    assert.equal(pkgDocxRes.data.totalTax, "4,500.00");
    assert.equal(pkgDocxRes.data.totalAmount, "29,500.00");
    assert.equal(pkgDocxRes.data.invoiceNumber, "SPM/02/2026-27");
    const pkgPdfBuf = pkgDocxRes.isPdfDirect
      ? pkgDocxRes.buffer
      : await convertDocxToPdf(pkgDocxRes.buffer);
    assert.ok(Buffer.isBuffer(pkgPdfBuf) && pkgPdfBuf.slice(0, 4).toString() === "%PDF");

    const nonGstDocxRes = await generateInvoiceDocx(nonGstRes.data.invoice);
    assert.equal(nonGstDocxRes.data.subtotal, "6,500.00");
    assert.equal(nonGstDocxRes.data.totalAmount, "6,500.00");
    const nonGstPdfBuf = nonGstDocxRes.isPdfDirect
      ? nonGstDocxRes.buffer
      : await convertDocxToPdf(nonGstDocxRes.buffer);
    assert.ok(Buffer.isBuffer(nonGstPdfBuf) && nonGstPdfBuf.slice(0, 4).toString() === "%PDF");
  } finally {
    Invoice.findOne = orig.invFindOne;
    Invoice.findOneAndUpdate = orig.invFindOneAndUpdate;
    AuditLog.create = orig.auditCreate;
    CompanySetting.findOne = orig.compFindOne;
  }
});

console.log(`\n🎉 ALL ${passed} BUGFIX & INVOICE AMOUNT E2E TESTS PASSED SUCCESSFULLY!`);
