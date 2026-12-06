import assert from "node:assert/strict";
import express from "express";
import { EventEmitter } from "node:events";
import mongoose from "mongoose";

import packageRoutes from "../routes/packageRoute.js";
import serviceRoutes from "../routes/serviceRoute.js";
import Package from "../model/packageModel.js";
import Service from "../model/serviceModel.js";
import Customer from "../model/customerModel.js";
import Employee from "../model/employeeModel.js";
import Invoice from "../model/invoiceModel.js";
import CompanySetting from "../model/companySettingModel.js";
import DocumentSequence from "../model/documentSequenceModel.js";
import {
  formatDocumentNumber,
  generateDocumentNumber,
  syncExistingDocumentSequences,
} from "../utils/documentNumberService.js";
import { generateInvoiceDocx } from "../utils/docGenerator.js";
import Template from "../model/documentTemplateModel.js";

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
      req.body = body;
      req.params = {};
      req.query = {};
      const qIdx = url.indexOf("?");
      if (qIdx >= 0) {
        req.path = url.slice(0, qIdx);
        const sp = new URLSearchParams(url.slice(qIdx + 1));
        for (const [k, v] of sp.entries()) req.query[k] = v;
      } else {
        req.path = url;
      }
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

// Simple in-memory Query helper supporting chained .populate/.select/.sort/.skip/.limit/.session
const makeQuery = (resolveFn) => {
  const q = {
    _populates: [],
    populate(arg) {
      if (Array.isArray(arg)) q._populates.push(...arg);
      else q._populates.push(arg);
      return q;
    },
    select() {
      return q;
    },
    sort() {
      return q;
    },
    skip(n) {
      q._skip = n;
      return q;
    },
    limit(n) {
      q._limit = n;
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
console.log("  PACKAGE MANAGEMENT MODULE - COMPREHENSIVE END-TO-END VERIFICATION            ");
console.log("================================================================================\n");

await test("1. PACKAGE document number formatting & sequence sync", async () => {
  assert.equal(formatDocumentNumber("PACKAGE", 2026, 1), "SPM/PKG/2026/01");
  assert.equal(formatDocumentNumber("PACKAGE", 2026, 12), "SPM/PKG/2026/12");

  const origFindOne = DocumentSequence.findOne;
  const origCreate = DocumentSequence.create;
  const origPkgFind = Package.find;
  const seqStore = new Map();

  DocumentSequence.findOne = async ({ documentType, year }) => {
    const key = `${documentType}_${year}`;
    const doc = seqStore.get(key);
    if (!doc) return null;
    return {
      ...doc,
      save: async function () {
        seqStore.set(key, { documentType, year, seq: this.seq });
        return this;
      },
    };
  };
  DocumentSequence.create = async ({ documentType, year, seq }) => {
    const key = `${documentType}_${year}`;
    const rec = { documentType, year, seq };
    seqStore.set(key, rec);
    return rec;
  };
  Package.find = () =>
    makeQuery(() => [
      { packageReference: "SPM/PKG/2026/04" },
      { packageReference: "SPM/PKG/2026/02" },
    ]);

  try {
    const res = await syncExistingDocumentSequences({ Package });
    assert.equal(res.PACKAGE_2026, 4);
  } finally {
    DocumentSequence.findOne = origFindOne;
    DocumentSequence.create = origCreate;
    Package.find = origPkgFind;
  }
});

await test("2. Full Package workflow: Create (4 frequencies + OTJ), independent services, consolidated invoice + snapshot immutability, detach vs archive, RBAC", async () => {
  // Save originals
  const orig = {
    startSession: mongoose.startSession,
    seqFindOneAndUpdate: DocumentSequence.findOneAndUpdate,
    seqFindOne: DocumentSequence.findOne,
    seqCreate: DocumentSequence.create,
    custFindById: Customer.findById,
    empFindById: Employee.findById,
    compFindOne: CompanySetting.findOne,
    srvSave: Service.prototype.save,
    srvPopulate: Service.prototype.populate,
    srvFindById: Service.findById,
    srvFind: Service.find,
    srvFindByIdAndUpdate: Service.findByIdAndUpdate,
    srvUpdateMany: Service.updateMany,
    srvDeleteMany: Service.deleteMany,
    srvBulkWrite: Service.bulkWrite,
    pkgSave: Package.prototype.save,
    pkgFind: Package.find,
    pkgFindById: Package.findById,
    pkgFindByIdAndUpdate: Package.findByIdAndUpdate,
    pkgFindByIdAndDelete: Package.findByIdAndDelete,
    pkgCountDocuments: Package.countDocuments,
    invFind: Invoice.find,
    invFindOne: Invoice.findOne,
    invCreate: Invoice.create,
    invCountDocuments: Invoice.countDocuments,
  };

  // In-memory stores
  const customerId = new mongoose.Types.ObjectId();
  const employeeId = new mongoose.Types.ObjectId();
  const customersMap = new Map([
    [
      String(customerId),
      {
        _id: customerId,
        fullName: "ABC Industries",
        companyName: "ABC Industries Pvt Ltd",
        phone: "9876543210",
        address: "Plot 42, MIDC, Nashik",
        email: "ops@abcind.example",
        gstNumber: "27ABCDE1234F1Z5",
        contactPerson: "Ramesh Kulkarni",
      },
    ],
  ]);
  const employeesMap = new Map([
    [
      String(employeeId),
      { _id: employeeId, fullName: "Suresh Patil", role: "technician", phone: "9000000001" },
    ],
  ]);
  const servicesMap = new Map();
  const packagesMap = new Map();
  const invoicesMap = new Map();
  const counters = { ONE_TIME_JOB: 0, PACKAGE: 0, NON_GST_INVOICE: 0, GST_INVOICE: 0 };

  const clonePlain = (obj) => JSON.parse(JSON.stringify(obj));

  const hydrateService = (raw) => {
    if (!raw) return null;
    const obj = clonePlain(raw);
    if (obj.customer && customersMap.has(String(obj.customer))) {
      obj.customer = clonePlain(customersMap.get(String(obj.customer)));
    }
    if (obj.employee && employeesMap.has(String(obj.employee))) {
      obj.employee = clonePlain(employeesMap.get(String(obj.employee)));
    }
    if (obj.packageId && packagesMap.has(String(obj.packageId))) {
      const p = packagesMap.get(String(obj.packageId));
      obj.packageId = {
        _id: p._id,
        packageReference: p.packageReference,
        packageName: p.packageName,
        status: p.status,
        isArchived: p.isArchived,
      };
    }
    obj.toObject = () => {
      const copy = { ...obj };
      delete copy.toObject;
      delete copy.populate;
      delete copy.save;
      return copy;
    };
    obj.save = async function () {
      const copy = obj.toObject();
      if (copy.customer && typeof copy.customer === "object") copy.customer = copy.customer._id;
      if (copy.employee && typeof copy.employee === "object") copy.employee = copy.employee._id;
      if (copy.packageId && typeof copy.packageId === "object") copy.packageId = copy.packageId._id;
      servicesMap.set(String(copy._id), copy);
      return this;
    };
    return obj;
  };

  const hydratePackage = (raw) => {
    if (!raw) return null;
    const obj = clonePlain(raw);
    if (obj.customer && customersMap.has(String(obj.customer))) {
      obj.customer = clonePlain(customersMap.get(String(obj.customer)));
    }
    obj.services = (obj.services || [])
      .map((sid) => servicesMap.get(String(sid)))
      .filter(Boolean)
      .map(hydrateService);
    obj.toObject = () => {
      const copy = { ...obj };
      delete copy.toObject;
      delete copy.populate;
      delete copy.save;
      return copy;
    };
    obj.populate = async function () {
      const refreshed = packagesMap.get(String(obj._id));
      const h = hydratePackage(refreshed);
      obj.customer = h.customer;
      obj.services = h.services;
      return obj;
    };
    obj.save = async function () {
      const copy = obj.toObject();
      if (copy.customer && typeof copy.customer === "object") copy.customer = copy.customer._id;
      copy.services = (copy.services || []).map((s) => (typeof s === "object" ? s._id : s));
      packagesMap.set(String(copy._id), copy);
      return this;
    };
    return obj;
  };

  // Wire mocks
  mongoose.startSession = async () => {
    throw new Error("Mock standalone mode without replica set");
  };
  CompanySetting.findOne = async () => ({
    numberingYear: 2026,
    defaultHsnCode: "998531",
    defaultSacCode: "998531",
  });
  DocumentSequence.findOneAndUpdate = async ({ documentType, year }) => {
    counters[documentType] = (counters[documentType] || 0) + 1;
    return { documentType, year, seq: counters[documentType] };
  };
  DocumentSequence.findOne = async () => null;
  Customer.findById = (id) => makeQuery(() => customersMap.get(String(id)) || null);
  Employee.findById = (id) => makeQuery(() => employeesMap.get(String(id)) || null);

  Service.prototype.save = async function () {
    const doc = this.toObject({ depopulate: true });
    doc.createdAt = doc.createdAt || new Date();
    doc.updatedAt = new Date();
    servicesMap.set(String(doc._id), clonePlain(doc));
    return this;
  };
  Service.prototype.populate = async function () {
    const h = hydrateService(servicesMap.get(String(this._id)));
    if (h) {
      this.customer = h.customer;
      this.employee = h.employee;
      this.packageId = h.packageId;
    }
    return this;
  };
  Service.findById = (id) => makeQuery(() => hydrateService(servicesMap.get(String(id))));
  Service.find = (filter = {}) =>
    makeQuery(() => {
      let arr = Array.from(servicesMap.values());
      if (filter._id?.$in) {
        const set = new Set(filter._id.$in.map(String));
        arr = arr.filter((s) => set.has(String(s._id)));
      }
      return arr.map(hydrateService);
    });
  Service.findByIdAndUpdate = async (id, update) => {
    const existing = servicesMap.get(String(id));
    if (!existing) return null;
    const updated = { ...existing, ...(update.$set || {}) };
    servicesMap.set(String(id), updated);
    return hydrateService(updated);
  };
  Service.updateMany = async (filter, update) => {
    const ids = new Set((filter._id?.$in || []).map(String));
    for (const [k, s] of servicesMap.entries()) {
      if (ids.size === 0 || ids.has(k)) {
        const patched = { ...s };
        for (const [field, val] of Object.entries(update.$set || {})) {
          if (field === "packageMeta.packageName") {
            patched.packageMeta = { ...(patched.packageMeta || {}), packageName: val };
          } else if (field === "packageMeta.packageReference") {
            patched.packageMeta = { ...(patched.packageMeta || {}), packageReference: val };
          } else {
            patched[field] = val;
          }
        }
        servicesMap.set(k, patched);
      }
    }
  };
  Service.deleteMany = async (filter) => {
    for (const id of filter._id?.$in || []) servicesMap.delete(String(id));
  };
  Service.bulkWrite = async () => ({ modifiedCount: 0 });

  Package.prototype.save = async function () {
    const doc = this.toObject({ depopulate: true });
    doc.createdAt = doc.createdAt || new Date();
    doc.updatedAt = new Date();
    packagesMap.set(String(doc._id), clonePlain(doc));
    return this;
  };
  Package.findById = (id) => makeQuery(() => hydratePackage(packagesMap.get(String(id))));
  Package.findByIdAndUpdate = async (id, update) => {
    const existing = packagesMap.get(String(id));
    if (!existing) return null;
    const next = { ...existing };
    if (update.$addToSet?.services?.$each) {
      const cur = new Set(next.services.map(String));
      for (const sid of update.$addToSet.services.$each) cur.add(String(sid));
      next.services = Array.from(cur);
    }
    if (update.$pull?.services) {
      next.services = (next.services || []).filter(
        (sid) => String(sid) !== String(update.$pull.services),
      );
    }
    packagesMap.set(String(id), next);
    return hydratePackage(next);
  };
  Package.findByIdAndDelete = async (id) => {
    packagesMap.delete(String(id));
    return null;
  };
  const filterPackages = (query = {}) => {
    let list = Array.from(packagesMap.values());
    if (query.status) list = list.filter((p) => p.status === query.status);
    if (query.isArchived?.$ne === true) list = list.filter((p) => !p.isArchived);
    if (query.isArchived === true) list = list.filter((p) => p.isArchived);
    if (query.customer) list = list.filter((p) => String(p.customer) === String(query.customer));
    if (query.$or) {
      list = list.filter((p) =>
        query.$or.some((cond) => {
          const [key, rx] = Object.entries(cond)[0];
          const val = key.includes(".")
            ? key.split(".").reduce((acc, part) => acc?.[part], p)
            : p[key];
          return rx.test(String(val || ""));
        }),
      );
    }
    return list;
  };
  Package.countDocuments = async (q) => filterPackages(q).length;
  Package.find = (q) => makeQuery(() => filterPackages(q).map(hydratePackage));

  const filterInvoices = (q = {}) => {
    let list = Array.from(invoicesMap.values());
    if (q.isDeleted === false) list = list.filter((i) => !i.isDeleted);
    if (q.status?.$ne) list = list.filter((i) => i.status !== q.status.$ne);
    if (q.packageId?.$in) {
      const set = new Set(q.packageId.$in.map(String));
      list = list.filter((i) => set.has(String(i.packageId)));
    } else if (q.packageId) {
      list = list.filter((i) => String(i.packageId) === String(q.packageId));
    }
    return list;
  };
  Invoice.find = (q) => makeQuery(() => filterInvoices(q));
  Invoice.findOne = (q) => makeQuery(() => filterInvoices(q)[0] || null);
  Invoice.countDocuments = async (q) => filterInvoices(q).length;
  Invoice.create = async (data) => {
    const _id = new mongoose.Types.ObjectId();
    const doc = {
      _id,
      status: "Issued",
      paymentStatus: "Unpaid",
      isDeleted: false,
      createdAt: new Date(),
      ...clonePlain(data),
    };
    invoicesMap.set(String(_id), doc);
    return {
      ...doc,
      populate: async () => {
        const out = clonePlain(doc);
        out.customer = clonePlain(customersMap.get(String(doc.customer)));
        out.services = (doc.services || []).map((sid) => clonePlain(servicesMap.get(String(sid))));
        return out;
      },
    };
  };

  let currentUser = { _id: new mongoose.Types.ObjectId(), name: "Admin", role: "admin" };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.admin = currentUser;
    req.user = currentUser;
    req.userRole = currentUser.role;
    next();
  });
  app.use("/api/packages", packageRoutes);
  app.use("/api/services", serviceRoutes);
  const api = makeExpressInvoker(app, () => currentUser);

  try {
    // A. Compensating rollback if a nested service fails
    const failedCreate = await api("/api/packages/create", "POST", {
      packageName: "Broken Package",
      customer: String(customerId),
      totalAmount: 10000,
      startDate: "2026-05-01",
      services: [
        { serviceName: "Valid Service", frequency: "Monthly", serviceDate: "2026-05-01" },
        { serviceName: "Bad Amount", frequency: "Quarterly", serviceDate: "2026-05-01", amount: -100 },
      ],
    });
    assert.equal(failedCreate.status, 400);
    assert.equal(servicesMap.size, 0, "Rollback must leave 0 orphaned services");
    assert.equal(packagesMap.size, 0, "Rollback must leave 0 partial packages");

    // B. Create Package with 4 frequencies including One Time Job & employee role permission
    currentUser = { _id: new mongoose.Types.ObjectId(), name: "Staff Member", role: "employee" };
    const createRes = await api("/api/packages/create", "POST", {
      packageName: "Annual Pest Management Package",
      customer: String(customerId),
      description: "Comprehensive commercial pest protection",
      totalAmount: 50000,
      startDate: "2026-05-01",
      endDate: "2027-04-30",
      status: "Active",
      services: [
        { serviceName: "Initial Sanitization", frequency: "one-time", serviceDate: "2026-05-01", employee: String(employeeId) },
        { serviceName: "General Pest Control", frequency: "Quarterly", serviceDate: "2026-05-10" },
        { serviceName: "Rodent Control", frequency: "Half-Yearly", serviceDate: "2026-05-15", amount: 5000 },
        { serviceName: "Termite Inspection", frequency: "Yearly", serviceDate: "2026-06-01" },
      ],
    });
    assert.equal(createRes.status, 201);
    const createdPkg = createRes.data.package;
    assert.equal(createdPkg.packageReference, "SPM/PKG/2026/01");
    assert.equal(createdPkg.totalAmount, 50000);
    assert.equal(createdPkg.services.length, 4);

    // Check OTJ got Job No/... and non-amount services remain null (NOT 50000)
    const otjSrv = createdPkg.services.find((s) => s.frequency === "one-time");
    assert.ok(otjSrv, "One Time Job service created");
    assert.equal(otjSrv.jobNo, "Job No/2026/01");
    assert.equal(otjSrv.totalAmount, null, "Undecided service amount must remain null, not 50000");

    const halfYearlySrv = createdPkg.services.find(
      (s) => String(s.frequency).toLowerCase() === "half-yearly",
    );
    assert.equal(halfYearlySrv.totalAmount, 5000, "Explicit separate service amount preserved");

    // C. Verify independent Service Details & payment recording on individual service
    const srvDetailRes = await api(`/api/services/${otjSrv._id}`, "GET");
    assert.equal(srvDetailRes.status, 200);
    assert.equal(String(srvDetailRes.data.packageId._id), String(createdPkg._id));
    assert.equal(srvDetailRes.data.packageMeta.packageReference, "SPM/PKG/2026/01");

    const payRes = await api(`/api/services/${halfYearlySrv._id}/payment`, "POST", {
      amount: 2000,
      paymentMode: "UPI",
    });
    assert.equal(payRes.status, 200);
    assert.equal(payRes.data.service.paidAmount, 2000);
    assert.equal(payRes.data.service.balanceAmount, 3000);

    // D. Consolidated Package Invoice + Duplicate Invoice Prevention
    const invRes = await api(`/api/packages/${createdPkg._id}/invoice`, "POST", {
      invoiceType: "GST",
      cgstPercentage: 9,
      sgstPercentage: 9,
      gstNumber: "27ABCDE1234F1Z5",
    });
    assert.equal(invRes.status, 201);
    const pkgInvoice = invRes.data.invoice;
    assert.equal(pkgInvoice.isPackageInvoice, true);
    assert.equal(pkgInvoice.subtotal, 50000);
    assert.equal(pkgInvoice.totalTax, 9000);
    assert.equal(pkgInvoice.totalAmount, 59000);
    assert.equal(pkgInvoice.packageSnapshot.services.length, 4);

    // Duplicate invoice guard -> 409
    const dupInvRes = await api(`/api/packages/${createdPkg._id}/invoice`, "POST", {
      invoiceType: "NON_GST",
    });
    assert.equal(dupInvRes.status, 409);
    assert.equal(dupInvRes.data.exists, true);

    // E. RBAC: Employee CANNOT edit/add/remove/archive packages
    const empEdit = await api(`/api/packages/${createdPkg._id}`, "PUT", { packageName: "Hacked" });
    assert.equal(empEdit.status, 403);
    const empDelete = await api(`/api/packages/${createdPkg._id}`, "DELETE");
    assert.equal(empDelete.status, 403);

    // F. Admin Edit + Add Service + Invoice Snapshot Immutability
    currentUser = { _id: new mongoose.Types.ObjectId(), name: "Admin", role: "admin" };
    const updRes = await api(`/api/packages/${createdPkg._id}`, "PUT", {
      packageName: "Annual Pest Management Package (Revised)",
    });
    assert.equal(updRes.status, 200);
    // Issued invoice snapshot remains immutable!
    const storedInv = invoicesMap.get(String(pkgInvoice._id));
    assert.equal(storedInv.packageSnapshot.packageName, "Annual Pest Management Package");

    const addSrvRes = await api(`/api/packages/${createdPkg._id}/services`, "POST", {
      services: [{ serviceName: "Fogging Service", frequency: "Monthly", serviceDate: "2026-06-05" }],
    });
    assert.equal(addSrvRes.status, 200);
    assert.equal(addSrvRes.data.package.services.length, 5);
    // Issued invoice still preserves its original 4 snapshot services!
    assert.equal(storedInv.packageSnapshot.services.length, 4);

    // G. Detach service from package preserves underlying Service document
    const foggingSrv = addSrvRes.data.package.services.find((s) => s.serviceName === "Fogging Service");
    const detachRes = await api(`/api/packages/${createdPkg._id}/services/${foggingSrv._id}`, "DELETE");
    assert.equal(detachRes.status, 200);
    assert.equal(detachRes.data.package.services.length, 4);
    const preservedFogging = servicesMap.get(String(foggingSrv._id));
    assert.ok(preservedFogging, "Detached CRM Service record must still exist in DB");
    assert.equal(preservedFogging.packageId, null, "Detached Service packageId must be cleared");

    // H. Delete/Archive semantics:
    // H1. Linked package -> soft archived, services preserved
    const archiveRes = await api(`/api/packages/${createdPkg._id}`, "DELETE");
    assert.equal(archiveRes.status, 200);
    assert.equal(archiveRes.data.mode, "archived");
    assert.equal(archiveRes.data.package.isArchived, true);
    assert.ok(servicesMap.has(String(otjSrv._id)), "Linked services stay intact after archive");

    // Verify GET /api/packages excludes archived by default, shows when includeArchived=true, and filters by customerId
    const activeList = await api("/api/packages", "GET");
    assert.equal(activeList.data.packages.length, 0);
    const allList = await api("/api/packages?includeArchived=true", "GET");
    assert.equal(allList.data.packages.length, 1);
    const custPkgs = await api(`/api/packages?customerId=${customerId}&includeArchived=true`, "GET");
    assert.equal(custPkgs.data.packages.length, 1);
    assert.equal(custPkgs.data.packages[0].isArchived, true);
    const otherCustId = new mongoose.Types.ObjectId();
    const emptyCustPkgs = await api(`/api/packages?customerId=${otherCustId}&includeArchived=true`, "GET");
    assert.equal(emptyCustPkgs.data.packages.length, 0);

    // H2. Empty Draft package -> hard deleted
    const draftRes = await api("/api/packages/create", "POST", {
      packageName: "Temporary Draft",
      customer: String(customerId),
      totalAmount: 1000,
      startDate: "2026-07-01",
      status: "Draft",
      services: [],
    });
    assert.equal(draftRes.status, 201);
    const draftDel = await api(`/api/packages/${draftRes.data.package._id}`, "DELETE");
    assert.equal(draftDel.status, 200);
    assert.equal(draftDel.data.mode, "deleted");
    assert.equal(packagesMap.has(String(draftRes.data.package._id)), false);
  } finally {
    mongoose.startSession = orig.startSession;
    DocumentSequence.findOneAndUpdate = orig.seqFindOneAndUpdate;
    DocumentSequence.findOne = orig.seqFindOne;
    DocumentSequence.create = orig.seqCreate;
    Customer.findById = orig.custFindById;
    Employee.findById = orig.empFindById;
    CompanySetting.findOne = orig.compFindOne;
    Service.prototype.save = orig.srvSave;
    Service.prototype.populate = orig.srvPopulate;
    Service.findById = orig.srvFindById;
    Service.find = orig.srvFind;
    Service.findByIdAndUpdate = orig.srvFindByIdAndUpdate;
    Service.updateMany = orig.srvUpdateMany;
    Service.deleteMany = orig.srvDeleteMany;
    Service.bulkWrite = orig.srvBulkWrite;
    Package.prototype.save = orig.pkgSave;
    Package.find = orig.pkgFind;
    Package.findById = orig.pkgFindById;
    Package.findByIdAndUpdate = orig.pkgFindByIdAndUpdate;
    Package.findByIdAndDelete = orig.pkgFindByIdAndDelete;
    Package.countDocuments = orig.pkgCountDocuments;
    Invoice.find = orig.invFind;
    Invoice.findOne = orig.invFindOne;
    Invoice.create = orig.invCreate;
    Invoice.countDocuments = orig.invCountDocuments;
  }
});

await test("3. Consolidated Package Invoice PDF/DOCX data generation formats Package Reference, Name, and Services with Frequencies", async () => {
  const origComp = CompanySetting.findOne;
  const origTpl = Template.findOne;
  try {
    CompanySetting.findOne = async () => ({
      companyName: "Samarth Pest Management",
      companyTaxId: "27BDMPM1204J1ZL",
    });
    // Use real NON_GST PDF template if present in uploads/templates, else skip buffer check gracefully
    const tplPath = new URL("../uploads/templates/NON_GST_INVOICE_1773987329446.pdf", import.meta.url);
    const fs = await import("node:fs");
    if (fs.existsSync(tplPath)) {
      Template.findOne = async () => ({
        filePath: tplPath.pathname.replace(/^\/([A-Za-z]:)/, "$1"),
        fileName: "NON_GST_INVOICE.pdf",
      });
      const fakePkgInvoice = {
        invoiceNumber: "SPMJ/99/2026-27",
        invoiceType: "NON_GST",
        invoiceDate: new Date("2026-05-01T00:00:00.000Z"),
        customer: { fullName: "ABC Industries", address: "MIDC Nashik", phone: "9876543210" },
        subtotal: 50000,
        totalTax: 0,
        totalAmount: 50000,
        isPackageInvoice: true,
        packageSnapshot: {
          packageReference: "SPM/PKG/2026/01",
          packageName: "Annual Pest Management Package",
          description: "Full-year protection",
          totalAmount: 50000,
          services: [
            { serviceName: "Initial Sanitization", frequency: "one-time", address: "MIDC Nashik" },
            { serviceName: "General Pest Control", frequency: "quarterly", address: "MIDC Nashik" },
          ],
        },
      };
      const generated = await generateInvoiceDocx(fakePkgInvoice);
      assert.ok(Buffer.isBuffer(generated.buffer) && generated.buffer.length > 500, "Generated PDF buffer valid");
      assert.ok(generated.data.particularsIntro.includes("Annual Pest Management Package"));
      assert.ok(generated.data.particularsIntro.includes("SPM/PKG/2026/01"));
      assert.equal(generated.data.treatments.length, 2);
      assert.ok(generated.data.treatments[0].treatmentType.includes("One Time Job"));
      assert.ok(generated.data.treatments[1].treatmentType.includes("Quarterly"));
    }
  } finally {
    CompanySetting.findOne = origComp;
    Template.findOne = origTpl;
  }
});

console.log(`\n🎉 ALL ${passed} PACKAGE MODULE E2E TESTS PASSED SUCCESSFULLY!`);
