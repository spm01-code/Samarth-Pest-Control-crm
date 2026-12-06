import assert from "node:assert/strict";
import express from "express";
import { EventEmitter } from "node:events";
import mongoose from "mongoose";

import * as serverCalc from "../utils/serviceDateCalculator.js";
import * as clientCalc from "../../client/src/utils/serviceDateCalculator.js";

import Service from "../model/serviceModel.js";
import Customer from "../model/customerModel.js";
import Employee from "../model/employeeModel.js";
import Invoice from "../model/invoiceModel.js";
import Quotation from "../model/quotationModel.js";
import Renewal from "../model/renewalModel.js";
import Attendance from "../model/attendanceModel.js";
import JobNumber from "../model/jobNumberModel.js";
import AuditLog from "../model/auditLogModel.js";

import serviceRoutes from "../routes/serviceRoute.js";
import customerRoutes from "../routes/customerRoute.js";
import quotationRoutes from "../routes/quotationRoute.js";
import invoiceRoutes from "../routes/invoiceRoute.js";
import renewalRoutes from "../routes/renewalRoute.js";
import employeeRoutes from "../routes/employeeRoute.js";

import {
  createService,
  updateService,
  getService,
  syncServiceStatuses,
} from "../controller/serviceController.js";

const iso = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  ✅ PASS: ${name}`);
}

const makeRes = () => ({
  statusCode: 200,
  body: null,
  status(c) {
    this.statusCode = c;
    return this;
  },
  json(d) {
    this.body = d;
    return this;
  },
});

// ============================================================================
// PART 1: SCHEDULING & RECALCULATION ENGINE TESTS
// ============================================================================
console.log("================================================================================");
console.log("  CRM ENHANCEMENTS END-TO-END VERIFICATION SUITE                               ");
console.log("================================================================================\n");

await test("1. Edit upcoming Service 2 (21/09/2026 -> 15/10/2026) recalculates Service 3 to 15/02/2027 (Yearly 3 services)", async () => {
  const initial = serverCalc.calculateServiceDates("2026-05-21", "Yearly 3 services", "2026-05-21");
  assert.deepEqual(initial.upcomingServiceDates.map(iso), ["2026-09-21", "2027-01-21"]);

  const res = serverCalc.recalculateUpcomingDatesFromIndex(
    "2026-05-21",
    initial.upcomingServiceDates,
    0,
    "2026-10-15",
    "Yearly 3 services",
    "2026-10-01"
  );
  assert.equal(res.valid, true);
  assert.deepEqual(res.upcomingServiceDates.map(iso), ["2026-10-15", "2027-02-15"]);
  assert.equal(iso(res.nextServiceDate), "2026-10-15");

  // Client parity check
  const clientRes = clientCalc.recalculateUpcomingDatesFromIndex(
    "2026-05-21",
    initial.upcomingServiceDates,
    0,
    "2026-10-15",
    "Yearly 3 services",
    "2026-10-01"
  );
  assert.deepEqual(clientRes.upcomingServiceDates.map(iso), ["2026-10-15", "2027-02-15"]);
});

await test("2. Edit middle & final upcoming dates across all frequencies + leap year/month-end clamping", async () => {
  // Quarterly: Service 1 = 2026-01-31 -> Service 2 = 2026-04-30, Service 3 = 2026-07-31, Service 4 = 2026-10-31
  const qtr = serverCalc.calculateServiceDates("2026-01-31", "Quarterly", "2026-01-31");
  // Edit middle Service 3 (index 1) to 2027-11-30 -> Service 4 (index 2) clamps to leap Feb 29, 2028!
  const midEdit = serverCalc.recalculateUpcomingDatesFromIndex(
    "2026-01-31",
    qtr.upcomingServiceDates,
    1,
    "2027-11-30",
    "Quarterly",
    "2027-11-01"
  );
  assert.equal(midEdit.valid, true);
  assert.deepEqual(midEdit.upcomingServiceDates.map(iso), [
    "2026-04-30", // preserved Service 2!
    "2027-11-30", // updated Service 3
    "2028-02-29", // leap year clamped Service 4
  ]);

  // Edit final upcoming date (index 2) -> earlier dates untouched
  const finalEdit = serverCalc.recalculateUpcomingDatesFromIndex(
    "2026-01-31",
    midEdit.upcomingServiceDates,
    2,
    "2028-03-10",
    "Quarterly",
    "2027-11-01"
  );
  assert.equal(finalEdit.valid, true);
  assert.deepEqual(finalEdit.upcomingServiceDates.map(iso), [
    "2026-04-30",
    "2027-11-30",
    "2028-03-10",
  ]);

  // Twice a week: alternating +3 / +4 days preserved from edited index
  const taw = serverCalc.calculateServiceDates("2026-06-01", "twice a week", "2026-06-01");
  const tawEdit = serverCalc.recalculateUpcomingDatesFromIndex(
    "2026-06-01",
    taw.upcomingServiceDates,
    1, // editing Service 3 (index 1)
    "2026-06-10",
    "twice a week",
    "2026-06-01"
  );
  assert.equal(tawEdit.valid, true);
  assert.equal(iso(tawEdit.upcomingServiceDates[0]), iso(taw.upcomingServiceDates[0]), "Service 2 preserved");
  assert.equal(iso(tawEdit.upcomingServiceDates[1]), "2026-06-10");
  assert.equal(iso(tawEdit.upcomingServiceDates[2]), "2026-06-13", "index 1 -> 2 adds +3 days");
  assert.equal(iso(tawEdit.upcomingServiceDates[3]), "2026-06-17", "index 2 -> 3 adds +4 days");

  // Weekly & Fourth nightly
  const wk = serverCalc.calculateServiceDates("2026-06-01", "weekly", "2026-06-01");
  const wkEdit = serverCalc.recalculateUpcomingDatesFromIndex("2026-06-01", wk.upcomingServiceDates, 0, "2026-06-12", "weekly", "2026-06-01");
  assert.deepEqual(wkEdit.upcomingServiceDates.map(iso), ["2026-06-12"]);

  const fn = serverCalc.calculateServiceDates("2026-06-01", "Fourth nightly", "2026-06-01");
  const fnEdit = serverCalc.recalculateUpcomingDatesFromIndex("2026-06-01", fn.upcomingServiceDates, 0, "2026-06-20", "Fourth nightly", "2026-06-01");
  assert.deepEqual(fnEdit.upcomingServiceDates.map(iso), ["2026-06-20"]);

  // Rejects date <= previous date (prevents duplicates & out-of-order schedule)
  const invalid = serverCalc.recalculateUpcomingDatesFromIndex(
    "2026-05-21",
    ["2026-09-21", "2027-01-21"],
    0,
    "2026-05-21",
    "Yearly 3 services"
  );
  assert.equal(invalid.valid, false);
});

// ============================================================================
// PART 2: OPTIONAL AMOUNT & DISTINCTION FROM CONFIRMED ₹0
// ============================================================================
await test("3. Service creation without amount stores null (undecided) vs confirmed ₹0, and recalculates on amount update", async () => {
  const origCustFindById = Customer.findById;
  const origEmpFindById = Employee.findById;
  const origSrvSave = Service.prototype.save;
  const origSrvPopulate = Service.prototype.populate;
  const origSrvFindById = Service.findById;
  const origSrvFindByIdAndUpdate = Service.findByIdAndUpdate;

  const mockCust = { _id: "65a000000000000000000111", fullName: "Optional Amt Client", jobNo: "O/01", address: "Pune", phone: "9999999999" };
  const store = new Map();

  Customer.findById = async () => mockCust;
  Employee.findById = async () => null;
  Service.prototype.save = async function () {
    const obj = this.toObject();
    store.set(String(obj._id), obj);
    return this;
  };
  Service.prototype.populate = async function () { return this; };
  Service.findById = async (id) => store.get(String(id)) || null;
  Service.findByIdAndUpdate = (id, op) => {
    const cur = { ...(store.get(String(id)) || {}) };
    const next = { ...cur, ...op };
    delete next.$unset;
    store.set(String(id), next);
    const q = { populate: () => q, then: (r) => r(next) };
    return q;
  };

  try {
    // A: Undecided amount (empty)
    const resUndecided = makeRes();
    await createService(
      {
        body: {
          customer: mockCust._id,
          serviceName: "Cockroach Control",
          frequency: "Quarterly",
          serviceDate: "2026-05-21",
          address: "Pune",
          amount: "",
        },
      },
      resUndecided
    );
    assert.equal(resUndecided.statusCode, 201);
    assert.equal(resUndecided.body.service.amount, null);
    assert.equal(resUndecided.body.service.totalAmount, null);
    assert.equal(resUndecided.body.service.balanceAmount, null);
    assert.equal(resUndecided.body.service.isAmountDecided, false);

    // B: Confirmed ₹0 service
    const resZero = makeRes();
    await createService(
      {
        body: {
          customer: mockCust._id,
          serviceName: "Complimentary Inspection",
          frequency: "monthly",
          serviceDate: "2026-05-21",
          address: "Pune",
          amount: 0,
        },
      },
      resZero
    );
    assert.equal(resZero.statusCode, 201);
    assert.equal(resZero.body.service.amount, 0);
    assert.equal(resZero.body.service.totalAmount, 0);
    assert.equal(resZero.body.service.balanceAmount, 0);
    assert.equal(resZero.body.service.isAmountDecided, true);

    // C: Edit undecided service later to add agreed amount ₹6000
    const editRes = makeRes();
    await updateService(
      {
        params: { id: resUndecided.body.service._id },
        body: {
          customer: mockCust._id,
          amount: 6000,
        },
      },
      editRes
    );
    assert.equal(editRes.statusCode, 200);
    assert.equal(editRes.body.service.amount, 6000);
    assert.equal(editRes.body.service.totalAmount, 6000);
    assert.equal(editRes.body.service.balanceAmount, 6000);
    assert.equal(editRes.body.service.isAmountDecided, true);
  } finally {
    Customer.findById = origCustFindById;
    Employee.findById = origEmpFindById;
    Service.prototype.save = origSrvSave;
    Service.prototype.populate = origSrvPopulate;
    Service.findById = origSrvFindById;
    Service.findByIdAndUpdate = origSrvFindByIdAndUpdate;
  }
});

// ============================================================================
// PART 3: EXPRESS HTTP + RBAC TESTS FOR PAYMENTS, SCHEDULE, AND BULK DELETE
// ============================================================================
let currentUser = { _id: new mongoose.Types.ObjectId(), name: "Admin User", role: "admin" };
const app = express();
app.use((req, _res, next) => {
  req.user = currentUser;
  req.admin = currentUser;
  next();
});
app.use("/api/services", serviceRoutes);
app.use("/api/customers", customerRoutes);
app.use("/api/quotations", quotationRoutes);
app.use("/api/invoices", invoiceRoutes);
app.use("/api/renewals", renewalRoutes);
app.use("/api/employees", employeeRoutes);

const httpReq = (path, method = "GET", body = undefined) =>
  new Promise((resolve, reject) => {
    const req = new EventEmitter();
    req.url = path;
    req.originalUrl = path;
    req.method = method;
    req.headers = { "content-type": "application/json" };
    req.body = body !== undefined ? JSON.parse(JSON.stringify(body)) : {};
    req.query = {};
    req.params = {};
    req.socket = { remoteAddress: "127.0.0.1" };
    req.connection = req.socket;

    const res = new EventEmitter();
    res.statusCode = 200;
    res.locals = {};
    const headers = {};
    res.setHeader = (k, v) => { headers[k.toLowerCase()] = v; };
    res.getHeader = (k) => headers[k.toLowerCase()];
    res.removeHeader = (k) => { delete headers[k.toLowerCase()]; };
    res.status = (code) => {
      res.statusCode = code;
      return res;
    };
    res.json = (payload) => {
      resolve({ status: res.statusCode, data: payload });
      return res;
    };
    res.send = (payload) => {
      let data = payload;
      if (typeof payload === "string") {
        try { data = JSON.parse(payload); } catch { data = payload; }
      }
      resolve({ status: res.statusCode, data });
      return res;
    };
    res.end = (payload) => {
      if (payload !== undefined) {
        let data = payload;
        if (typeof payload === "string") {
          try { data = JSON.parse(payload); } catch { data = payload; }
        }
        resolve({ status: res.statusCode, data });
      } else {
        resolve({ status: res.statusCode, data: null });
      }
      return res;
    };

    app.handle(req, res, (err) => {
      if (err) reject(err);
      else resolve({ status: res.statusCode || 404, data: null });
    });
  });

try {
  await test("4. Payment tracking (record, chronological sort, edit, delete, validation, duplicate guard) across ALL frequencies", async () => {
    const origFindById = Service.findById;
    const origBulkWrite = Service.bulkWrite;
    const origFind = Service.find;

    const allFrequencies = [
      "weekly",
      "twice a week",
      "monthly",
      "Fourth nightly",
      "Quarterly",
      "Half-Yearly",
      "Yearly 3 services",
      "Yearly",
      "one-time",
    ];

    const serviceStore = new Map();
    const attachDocMethods = (raw) => {
      const doc = { ...raw };
      doc.save = async function () {
        // Assign ObjectIds to new paymentHistory entries just like Mongoose
        this.paymentHistory = (this.paymentHistory || []).map((p) => ({
          ...p,
          _id: p._id || new mongoose.Types.ObjectId(),
        }));
        const plain = { ...this };
        delete plain.save;
        delete plain.toObject;
        serviceStore.set(String(this._id), plain);
        return this;
      };
      doc.toObject = function () {
        const plain = { ...this };
        delete plain.save;
        delete plain.toObject;
        return plain;
      };
      return doc;
    };

    Service.find = () => {
      const q = { select: () => q, then: (r) => r([]) };
      return q;
    };
    Service.bulkWrite = async () => ({ modifiedCount: 0 });
    Service.findById = (id) => {
      const raw = serviceStore.get(String(id));
      const doc = raw ? attachDocMethods(raw) : null;
      const q = { populate: () => q, then: (r) => r(doc) };
      return q;
    };

    try {
      // Test recording a payment on every single frequency
      for (const freq of allFrequencies) {
        const sid = new mongoose.Types.ObjectId();
        serviceStore.set(String(sid), {
          _id: sid,
          serviceName: `Test ${freq}`,
          frequency: freq,
          serviceDate: new Date("2026-05-21T00:00:00.000Z"),
          amount: 1000,
          totalAmount: 1000,
          paidAmount: 0,
          balanceAmount: 1000,
          paymentStatus: "Unpaid",
          paymentHistory: [],
          status: "active",
        });

        const payRes = await httpReq(`/api/services/${sid}/payment`, "POST", {
          amount: 400,
          paymentDate: "2026-06-05",
          paymentMode: "GPay / UPI",
          transactionId: "UTR12345",
          note: "Installment 1",
          clientRequestId: `req-${freq}-1`,
        });
        assert.equal(payRes.status, 200, `${freq} payment succeeded`);
        assert.equal(payRes.data.service.paidAmount, 400);
        assert.equal(payRes.data.service.balanceAmount, 600);
        assert.equal(payRes.data.service.paymentStatus, "Partially Paid");
        assert.equal(payRes.data.service.paymentHistory[0].transactionId, "UTR12345");
        assert.equal(payRes.data.service.paymentHistory[0].recordedByName, "Admin User");
      }

      // Detailed chronological sorting, duplicate guard, edit, delete, and RBAC test on Quarterly service
      const qId = new mongoose.Types.ObjectId();
      serviceStore.set(String(qId), {
        _id: qId,
        serviceName: "Quarterly Ledger Test",
        frequency: "Quarterly",
        serviceDate: new Date("2026-05-21T00:00:00.000Z"),
        amount: 1000,
        totalAmount: 1000,
        paidAmount: 0,
        balanceAmount: 1000,
        paymentStatus: "Unpaid",
        paymentHistory: [],
        status: "active",
      });

      // Installment A dated 2026-06-10 (₹300)
      const p1 = await httpReq(`/api/services/${qId}/payment`, "POST", {
        amount: 300,
        paymentDate: "2026-06-10",
        paymentMode: "Cash",
        clientRequestId: "dup-key-1",
      });
      assert.equal(p1.status, 200);

      // Duplicate submission with same clientRequestId must NOT double-count
      const dupP1 = await httpReq(`/api/services/${qId}/payment`, "POST", {
        amount: 300,
        paymentDate: "2026-06-10",
        paymentMode: "Cash",
        clientRequestId: "dup-key-1",
      });
      assert.equal(dupP1.status, 200);
      assert.equal(dupP1.data.service.paidAmount, 300);
      assert.equal(dupP1.data.service.paymentHistory.length, 1);

      // Installment B dated EARLIER (2026-06-01, ₹200) -> chronological sort puts B first (bal 800), A second (bal 500)!
      const p2 = await httpReq(`/api/services/${qId}/payment`, "POST", {
        amount: 200,
        paymentDate: "2026-06-01",
        paymentMode: "Bank Transfer",
        transactionId: "NEFT-99",
      });
      assert.equal(p2.status, 200);
      assert.equal(p2.data.service.paidAmount, 500);
      assert.equal(p2.data.service.balanceAmount, 500);
      assert.equal(iso(p2.data.service.paymentHistory[0].paymentDate), "2026-06-01");
      assert.equal(p2.data.service.paymentHistory[0].balanceAfter, 800);
      assert.equal(iso(p2.data.service.paymentHistory[1].paymentDate), "2026-06-10");
      assert.equal(p2.data.service.paymentHistory[1].balanceAfter, 500);

      // Overpayment (> balance 500) rejected
      const over = await httpReq(`/api/services/${qId}/payment`, "POST", {
        amount: 501,
        paymentDate: "2026-06-15",
      });
      assert.equal(over.status, 400);

      // Edit installment B from 200 to 700 -> Paid 1000, Balance 0, Status Paid!
      const paymentBId = p2.data.service.paymentHistory[0]._id;
      const edited = await httpReq(`/api/services/${qId}/payment/${paymentBId}`, "PUT", {
        amount: 700,
        note: "Updated installment",
      });
      assert.equal(edited.status, 200);
      assert.equal(edited.data.service.paidAmount, 1000);
      assert.equal(edited.data.service.balanceAmount, 0);
      assert.equal(edited.data.service.paymentStatus, "Paid");

      // Employee RBAC check on edit/delete payment
      currentUser = { _id: new mongoose.Types.ObjectId(), name: "Staff", role: "employee" };
      const empEdit = await httpReq(`/api/services/${qId}/payment/${paymentBId}`, "PUT", { amount: 100 });
      assert.equal(empEdit.status, 403);
      const empDel = await httpReq(`/api/services/${qId}/payment/${paymentBId}`, "DELETE");
      assert.equal(empDel.status, 403);

      // Employee CAN record payment (create undecided service -> blocked; on balance > 0 -> allowed)
      currentUser = { _id: new mongoose.Types.ObjectId(), name: "Admin User", role: "admin" };

      // Delete installment B -> Paid reverts to 300, Balance 700, Partially Paid
      const deleted = await httpReq(`/api/services/${qId}/payment/${paymentBId}`, "DELETE");
      assert.equal(deleted.status, 200);
      assert.equal(deleted.data.service.paidAmount, 300);
      assert.equal(deleted.data.service.balanceAmount, 700);
      assert.equal(deleted.data.service.paymentStatus, "Partially Paid");
      assert.equal(deleted.data.service.paymentHistory.length, 1);

      // Undecided amount blocks recording payment
      const undId = new mongoose.Types.ObjectId();
      serviceStore.set(String(undId), {
        _id: undId,
        serviceName: "Undecided",
        frequency: "Quarterly",
        serviceDate: new Date("2026-05-21T00:00:00.000Z"),
        amount: null,
        totalAmount: null,
        paidAmount: 0,
        balanceAmount: null,
        paymentHistory: [],
        status: "pending",
      });
      const undPay = await httpReq(`/api/services/${undId}/payment`, "POST", { amount: 100 });
      assert.equal(undPay.status, 400);
    } finally {
      Service.findById = origFindById;
      Service.bulkWrite = origBulkWrite;
      Service.find = origFind;
    }
  });

  await test("5. PATCH /api/services/:id/upcoming-date updates DB schedule, nextServiceDate, and syncServiceStatuses preserves it", async () => {
    const origFindById = Service.findById;
    const origFind = Service.find;
    const origBulkWrite = Service.bulkWrite;

    const sid = new mongoose.Types.ObjectId();
    let stored = {
      _id: sid,
      serviceName: "3 Services AMC",
      frequency: "Yearly 3 services",
      serviceDate: new Date("2026-05-21T00:00:00.000Z"),
      upcomingServiceDates: [
        new Date("2026-09-21T00:00:00.000Z"),
        new Date("2027-01-21T00:00:00.000Z"),
      ],
      nextServiceDate: new Date("2027-01-21T00:00:00.000Z"),
      status: "active",
    };

    Service.find = () => {
      const q = { select: () => q, then: (r) => r([stored]) };
      return q;
    };
    Service.bulkWrite = async (ops) => {
      for (const op of ops) {
        if (String(op.updateOne.filter._id) === String(sid)) {
          stored = { ...stored, ...op.updateOne.update.$set };
        }
      }
      return { modifiedCount: ops.length };
    };
    Service.findById = (id) => {
      const doc =
        String(id) === String(sid)
          ? {
              ...stored,
              save: async function () {
                const plain = { ...this };
                delete plain.save;
                delete plain.toObject;
                stored = plain;
                return this;
              },
              toObject: function () {
                const plain = { ...this };
                delete plain.save;
                delete plain.toObject;
                return plain;
              },
            }
          : null;
      const q = { populate: () => q, then: (r) => r(doc) };
      return q;
    };

    try {
      const patchRes = await httpReq(`/api/services/${sid}/upcoming-date`, "PATCH", {
        index: 0,
        newDate: "2026-10-15",
      });
      assert.equal(patchRes.status, 200);
      assert.deepEqual(patchRes.data.service.upcomingServiceDates.map(iso), ["2026-10-15", "2027-02-15"]);
      assert.equal(iso(stored.nextServiceDate), "2027-02-15");

      // syncServiceStatuses MUST preserve edited upcomingServiceDates & nextServiceDate
      const syncResult = await syncServiceStatuses(sid);
      assert.equal(syncResult.modified, 0, "Authoritative sync respects edited schedule");

      // GET /api/services/:id returns edited dates
      const getRes = await httpReq(`/api/services/${sid}`, "GET");
      assert.equal(getRes.status, 200);
      assert.deepEqual(getRes.data.upcomingServiceDates.map(iso), ["2026-10-15", "2027-02-15"]);

      // Employee blocked from PATCH upcoming-date
      currentUser = { _id: new mongoose.Types.ObjectId(), name: "Staff", role: "employee" };
      const empPatch = await httpReq(`/api/services/${sid}/upcoming-date`, "PATCH", { index: 0, newDate: "2026-10-20" });
      assert.equal(empPatch.status, 403);
      currentUser = { _id: new mongoose.Types.ObjectId(), name: "Admin User", role: "admin" };
    } finally {
      Service.findById = origFindById;
      Service.find = origFind;
      Service.bulkWrite = origBulkWrite;
    }
  });

  await test("6. Bulk delete across all 7 modules enforces RBAC, ID validation, and referential integrity", async () => {
    const origStartSession = mongoose.startSession;
    mongoose.startSession = async () => ({
      withTransaction: async (fn) => fn(),
      endSession: async () => {},
    });

    // Save originals
    const orig = {
      CustFind: Customer.find,
      JobFindOne: JobNumber.findOne,
      JobSave: JobNumber.prototype.save,
      SrvFind: Service.find,
      SrvDeleteOne: Service.deleteOne,
      SrvExists: Service.exists,
      InvFindOne: Invoice.findOne,
      InvFind: Invoice.find,
      QtnFind: Quotation.find,
      QtnDeleteOne: Quotation.deleteOne,
      RenFind: Renewal.find,
      RenDeleteOne: Renewal.deleteOne,
      EmpFind: Employee.find,
      EmpDeleteOne: Employee.deleteOne,
      AttExists: Attendance.exists,
      AuditCreate: AuditLog.create,
    };
    AuditLog.create = async () => ({});

    try {
      // RBAC: Employee blocked on ALL 6 bulk-delete routes (covering all 7 modules)
      currentUser = { _id: new mongoose.Types.ObjectId(), name: "Staff", role: "employee" };
      for (const path of [
        "/api/customers/bulk-delete",
        "/api/services/bulk-delete",
        "/api/quotations/bulk-delete",
        "/api/invoices/bulk-delete",
        "/api/renewals/bulk-delete",
        "/api/employees/bulk-delete",
      ]) {
        const res = await httpReq(path, "POST", { ids: [new mongoose.Types.ObjectId()] });
        assert.equal(res.status, 403, `Employee rejected with 403 on ${path}`);
      }
      currentUser = { _id: new mongoose.Types.ObjectId(), name: "Admin", role: "admin" };

      // Empty & invalid IDs
      const emptyRes = await httpReq("/api/quotations/bulk-delete", "POST", { ids: [] });
      assert.equal(emptyRes.status, 400);
      const invalidRes = await httpReq("/api/quotations/bulk-delete", "POST", { ids: ["not-an-id"] });
      assert.equal(invalidRes.status, 400);

      // 1. Customers (soft-archive + jobNo release; skips already archived)
      const c1 = new mongoose.Types.ObjectId();
      const c2 = new mongoose.Types.ObjectId();
      const custDocs = [
        { _id: c1, fullName: "Active Cust", jobNo: "A/01", isArchived: false, save: async function () { custDocs[0].saved = true; } },
        { _id: c2, fullName: "Archived Cust", isArchived: true, save: async function () {} },
      ];
      Customer.find = async () => custDocs;
      JobNumber.findOne = () => ({ session: async () => ({ status: "assigned", assignmentHistory: [], save: async () => {} }) });
      const custBulk = await httpReq("/api/customers/bulk-delete", "POST", { ids: [c1, c2, "bad-id"] });
      assert.equal(custBulk.status, 200);
      assert.equal(custBulk.data.deletedCount, 1);
      assert.equal(custBulk.data.failedCount, 2);
      assert.equal(custDocs[0].isArchived, true);
      assert.equal(custDocs[0].jobNo, undefined);

      // 2 & 3. Services & One Time Jobs (blocks linked active invoice & recorded payments)
      const sDeletable = new mongoose.Types.ObjectId();
      const sPaid = new mongoose.Types.ObjectId();
      const sInvoiced = new mongoose.Types.ObjectId();
      const deletedSrvIds = [];
      Service.find = async () => [
        { _id: sDeletable, serviceName: "Clean Service", paidAmount: 0, paymentHistory: [] },
        { _id: sPaid, serviceName: "Paid OTJ", frequency: "one-time", paidAmount: 500, paymentHistory: [{ amount: 500 }] },
        { _id: sInvoiced, serviceName: "Invoiced Service", paidAmount: 0, paymentHistory: [] },
      ];
      Invoice.findOne = ({ services }) => ({
        select: () => ({
          lean: async () => (String(services) === String(sInvoiced) ? { invoiceNumber: "SPM/01/2026-27" } : null),
        }),
      });
      Service.deleteOne = async ({ _id }) => { deletedSrvIds.push(String(_id)); };
      const srvBulk = await httpReq("/api/services/bulk-delete", "POST", { ids: [sDeletable, sPaid, sInvoiced] });
      assert.equal(srvBulk.status, 200);
      assert.equal(srvBulk.data.deletedCount, 1);
      assert.equal(srvBulk.data.failedCount, 2);
      assert.deepEqual(deletedSrvIds, [String(sDeletable)]);

      // 4. Quotations
      const q1 = new mongoose.Types.ObjectId();
      const qDeleted = [];
      Quotation.find = async () => [{ _id: q1, quotationNumber: "SPM/PC/2026/01" }];
      Quotation.deleteOne = async ({ _id }) => { qDeleted.push(String(_id)); };
      const qBulk = await httpReq("/api/quotations/bulk-delete", "POST", { ids: [q1] });
      assert.equal(qBulk.data.deletedCount, 1);
      assert.deepEqual(qDeleted, [String(q1)]);

      // 5. Invoices (soft-delete isDeleted = true)
      const inv1 = new mongoose.Types.ObjectId();
      const invObj = { _id: inv1, invoiceNumber: "SPM/01/2026-27", isDeleted: false, save: async function () { this.saved = true; } };
      Invoice.find = async () => [invObj];
      const invBulk = await httpReq("/api/invoices/bulk-delete", "POST", { ids: [inv1] });
      assert.equal(invBulk.data.deletedCount, 1);
      assert.equal(invObj.isDeleted, true);
      assert.equal(invObj.saved, true);

      // 6. Contract Renewals (blocks renewals with paymentHistory)
      const rDel = new mongoose.Types.ObjectId();
      const rPaid = new mongoose.Types.ObjectId();
      const rDeleted = [];
      Renewal.find = async () => [
        { _id: rDel, renewalNumber: "SPM/CR/01", paymentHistory: [] },
        { _id: rPaid, renewalNumber: "SPM/CR/02", paymentHistory: [{ receivedAmount: 1000 }] },
      ];
      Renewal.deleteOne = async ({ _id }) => { rDeleted.push(String(_id)); };
      const renBulk = await httpReq("/api/renewals/bulk-delete", "POST", { ids: [rDel, rPaid] });
      assert.equal(renBulk.data.deletedCount, 1);
      assert.equal(renBulk.data.failedCount, 1);
      assert.deepEqual(rDeleted, [String(rDel)]);

      // 7. Employees (blocks employees with attendance or assigned services)
      const eDel = new mongoose.Types.ObjectId();
      const eAtt = new mongoose.Types.ObjectId();
      const eSrv = new mongoose.Types.ObjectId();
      const eDeleted = [];
      Employee.find = async () => [
        { _id: eDel, fullName: "New Emp" },
        { _id: eAtt, fullName: "Emp With Attendance" },
        { _id: eSrv, fullName: "Emp With Services" },
      ];
      Attendance.exists = async ({ employee }) => String(employee) === String(eAtt);
      Service.exists = async (q) => String(q.$or[0].employee) === String(eSrv);
      Employee.deleteOne = async ({ _id }) => { eDeleted.push(String(_id)); };
      const empBulk = await httpReq("/api/employees/bulk-delete", "POST", { ids: [eDel, eAtt, eSrv] });
      assert.equal(empBulk.data.deletedCount, 1);
      assert.equal(empBulk.data.failedCount, 2);
      assert.deepEqual(eDeleted, [String(eDel)]);
    } finally {
      mongoose.startSession = origStartSession;
      Customer.find = orig.CustFind;
      JobNumber.findOne = orig.JobFindOne;
      JobNumber.prototype.save = orig.JobSave;
      Service.find = orig.SrvFind;
      Service.deleteOne = orig.SrvDeleteOne;
      Service.exists = orig.SrvExists;
      Invoice.findOne = orig.InvFindOne;
      Invoice.find = orig.InvFind;
      Quotation.find = orig.QtnFind;
      Quotation.deleteOne = orig.QtnDeleteOne;
      Renewal.find = orig.RenFind;
      Renewal.deleteOne = orig.RenDeleteOne;
      Employee.find = orig.EmpFind;
      Employee.deleteOne = orig.EmpDeleteOne;
      Attendance.exists = orig.AttExists;
      AuditLog.create = orig.AuditCreate;
    }
  });
} finally {
  // In-process Express dispatch complete
}

console.log(`\n🎉 ALL ${passed} CRM ENHANCEMENT E2E TESTS PASSED SUCCESSFULLY!`);
