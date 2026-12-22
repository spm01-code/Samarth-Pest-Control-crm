import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  normalizeSortOrder,
  getCreatedAtSortSpec,
} from "../utils/sortHelper.js";
import Customer from "../model/customerModel.js";
import Invoice from "../model/invoiceModel.js";
import Quotation from "../model/quotationModel.js";
import Renewal from "../model/renewalModel.js";
import Service from "../model/serviceModel.js";
import Employee from "../model/employeeModel.js";
import Package from "../model/packageModel.js";
import { getAllCustomers } from "../controller/customerController.js";
import { getInvoices } from "../controller/invoiceController.js";
import { getQuotations } from "../controller/quotationController.js";
import { getRenewals } from "../controller/renewalController.js";
import { getAllServices } from "../controller/serviceController.js";
import { getAllEmployees } from "../controller/employeeController.js";
import { getAllPackages } from "../controller/packageController.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "../..");

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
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

// Mongo-like sort simulator for { createdAt: dir, _id: dir }
// Matches MongoDB ordering where missing/null sorts lowest in ascending and highest-to-lowest puts present values first in descending.
const compareValue = (a, b) => {
  const aMissing = a === undefined || a === null;
  const bMissing = b === undefined || b === null;
  if (aMissing && bMissing) return 0;
  if (aMissing) return -1;
  if (bMissing) return 1;
  const av = a instanceof Date ? a.getTime() : a;
  const bv = b instanceof Date ? b.getTime() : b;
  if (av < bv) return -1;
  if (av > bv) return 1;
  return 0;
};

const applySortSpec = (rows, sortSpec) => {
  const entries = Object.entries(sortSpec);
  return [...rows].sort((a, b) => {
    for (const [key, dir] of entries) {
      const cmp = compareValue(a[key], b[key]);
      if (cmp !== 0) return cmp * dir;
    }
    return 0;
  });
};

const makeMockQuery = (dataset, capture) => {
  let activeSort = null;
  const q = {
    populate() {
      return q;
    },
    select() {
      return q;
    },
    sort(spec) {
      activeSort = spec;
      if (capture) capture.sortSpec = spec;
      return q;
    },
    lean: async () => (activeSort ? applySortSpec(dataset, activeSort) : [...dataset]),
    then(resolve, reject) {
      const out = activeSort ? applySortSpec(dataset, activeSort) : [...dataset];
      return Promise.resolve(out).then(resolve, reject);
    },
  };
  return q;
};

// Shared fixtures with:
// - opposite business dates / jobNo relative to createdAt
// - identical createdAt tie-breaker pair
// - legacy record with missing createdAt
const makeFixtures = (extra) => [
  {
    _id: "660000000000000000000001",
    createdAt: new Date("2026-01-10T10:00:00.000Z"),
    ...extra[0],
  },
  {
    _id: "660000000000000000000002",
    createdAt: new Date("2026-05-10T10:00:00.000Z"),
    ...extra[1],
  },
  {
    _id: "660000000000000000000003",
    createdAt: new Date("2026-05-10T10:00:00.000Z"), // tie with #2
    ...extra[2],
  },
  {
    _id: "660000000000000000000004",
    createdAt: new Date("2026-12-01T10:00:00.000Z"),
    ...extra[3],
  },
  {
    _id: "660000000000000000000000",
    // legacy record: missing createdAt
    ...extra[4],
  },
];

console.log("====================================================================");
console.log("  NEWEST FIRST / OLDEST FIRST SORTING - SIX CRM MODULES TEST SUITE  ");
console.log("====================================================================");

await test("1. sortHelper validates sortOrder and safely falls back to newest", async () => {
  assert.equal(normalizeSortOrder(undefined), "newest");
  assert.equal(normalizeSortOrder(null), "newest");
  assert.equal(normalizeSortOrder(""), "newest");
  assert.equal(normalizeSortOrder("newest"), "newest");
  assert.equal(normalizeSortOrder(" NEWEST "), "newest");
  assert.equal(normalizeSortOrder("oldest"), "oldest");
  assert.equal(normalizeSortOrder(" OldEsT "), "oldest");
  assert.equal(normalizeSortOrder("invalid"), "newest");
  assert.equal(normalizeSortOrder(["oldest"]), "newest");
  assert.equal(normalizeSortOrder({ $ne: "" }), "newest");

  assert.deepEqual(getCreatedAtSortSpec(undefined), { createdAt: -1, _id: -1 });
  assert.deepEqual(getCreatedAtSortSpec("newest"), { createdAt: -1, _id: -1 });
  assert.deepEqual(getCreatedAtSortSpec("oldest"), { createdAt: 1, _id: 1 });
  assert.deepEqual(getCreatedAtSortSpec("bad-value"), { createdAt: -1, _id: -1 });
});

const modules = [
  {
    name: "Customers",
    Model: Customer,
    handler: getAllCustomers,
    extract: (body) => body,
    filterTest: { query: { search: "Alpha", sortOrder: "oldest" }, checkFilter: (f) => assert.ok(f.$and) },
    fixtures: makeFixtures([
      { fullName: "Alpha Oldest", jobNo: "Z-999" },
      { fullName: "Mid Tie A", jobNo: "A-001" },
      { fullName: "Mid Tie B", jobNo: "A-002" },
      { fullName: "Newest", jobNo: "M-500" },
      { fullName: "Legacy Missing CreatedAt", jobNo: "B-001" },
    ]),
  },
  {
    name: "Invoices",
    Model: Invoice,
    handler: getInvoices,
    extract: (body) => {
      assert.equal(body.success, true);
      assert.equal(body.count, body.invoices.length);
      return body.invoices;
    },
    filterTest: { query: { invoiceType: "GST", sortOrder: "oldest" }, checkFilter: (f) => assert.equal(f.invoiceType, "GST") },
    fixtures: makeFixtures([
      { invoiceNumber: "INV-1", invoiceDate: new Date("2027-01-01"), invoiceType: "GST", isDeleted: false },
      { invoiceNumber: "INV-2", invoiceDate: new Date("2025-01-01"), invoiceType: "GST", isDeleted: false },
      { invoiceNumber: "INV-3", invoiceDate: new Date("2025-01-02"), invoiceType: "GST", isDeleted: false },
      { invoiceNumber: "INV-4", invoiceDate: new Date("2024-01-01"), invoiceType: "NON_GST", isDeleted: false },
      { invoiceNumber: "INV-LEGACY", invoiceDate: new Date("2023-01-01"), invoiceType: "GST", isDeleted: false },
    ]),
  },
  {
    name: "Quotations",
    Model: Quotation,
    handler: getQuotations,
    extract: (body) => {
      assert.equal(body.success, true);
      return body.quotations;
    },
    fixtures: makeFixtures([
      { quotationNumber: "Q-1", validUntil: new Date("2027-01-01") },
      { quotationNumber: "Q-2", validUntil: new Date("2025-01-01") },
      { quotationNumber: "Q-3", validUntil: new Date("2025-01-02") },
      { quotationNumber: "Q-4", validUntil: new Date("2024-01-01") },
      { quotationNumber: "Q-LEGACY" },
    ]),
  },
  {
    name: "Contract Renewals",
    Model: Renewal,
    handler: getRenewals,
    extract: (body) => {
      assert.equal(body.success, true);
      return body.renewals;
    },
    fixtures: makeFixtures([
      { renewalNumber: "R-1", renewalDate: new Date("2027-01-01") },
      { renewalNumber: "R-2", renewalDate: new Date("2025-01-01") },
      { renewalNumber: "R-3", renewalDate: new Date("2025-01-02") },
      { renewalNumber: "R-4", renewalDate: new Date("2024-01-01") },
      { renewalNumber: "R-LEGACY" },
    ]),
  },
  {
    name: "Services",
    Model: Service,
    handler: getAllServices,
    extract: (body) => body,
    fixtures: makeFixtures([
      { serviceName: "S-1", frequency: "monthly", startDate: new Date("2027-01-01"), status: "active" },
      { serviceName: "S-2", frequency: "one-time", startDate: new Date("2025-01-01"), status: "active" },
      { serviceName: "S-3", frequency: "one-time", startDate: new Date("2025-01-02"), status: "active" },
      { serviceName: "S-4", frequency: "quarterly", startDate: new Date("2024-01-01"), status: "active" },
      { serviceName: "S-LEGACY", frequency: "yearly", startDate: new Date("2023-01-01"), status: "active" },
    ]),
    skipSyncPatch: true,
  },
  {
    name: "Employees",
    Model: Employee,
    handler: getAllEmployees,
    extract: (body) => body,
    fixtures: makeFixtures([
      { fullName: "Emp 1", joiningDate: new Date("2027-01-01") },
      { fullName: "Emp 2", joiningDate: new Date("2025-01-01") },
      { fullName: "Emp 3", joiningDate: new Date("2025-01-02") },
      { fullName: "Emp 4", joiningDate: new Date("2024-01-01") },
      { fullName: "Emp Legacy" },
    ]),
  },
];

for (const mod of modules) {
  await test(`${mod.name}: newest/oldest/default/tie-break/legacy/unsupported/empty`, async () => {
    const origFind = mod.Model.find;
    const origBulkWrite = Service.bulkWrite;
    const origUpdateMany = Service.updateMany;
    try {
      if (mod.name === "Services") {
        Service.bulkWrite = async () => ({});
        Service.updateMany = async () => ({});
      }

      const capture = { filter: null, sortSpec: null };
      let currentDataset = mod.fixtures;
      mod.Model.find = (filter) => {
        capture.filter = filter;
        return makeMockQuery(currentDataset, capture);
      };

      // Default (missing sortOrder) -> newest
      const resDefault = makeRes();
      await mod.handler({ query: {} }, resDefault);
      assert.equal(resDefault.statusCode, 200);
      assert.deepEqual(capture.sortSpec, { createdAt: -1, _id: -1 });
      const defList = mod.extract(resDefault.body);
      assert.deepEqual(
        defList.map((r) => String(r._id)),
        [
          "660000000000000000000004", // newest createdAt
          "660000000000000000000003", // tie #3 > #2
          "660000000000000000000002",
          "660000000000000000000001", // oldest dated
          "660000000000000000000000", // legacy missing createdAt
        ],
      );

      // Explicit newest
      const resNewest = makeRes();
      await mod.handler({ query: { sortOrder: "newest" } }, resNewest);
      assert.equal(resNewest.statusCode, 200);
      assert.deepEqual(capture.sortSpec, { createdAt: -1, _id: -1 });
      assert.equal(mod.extract(resNewest.body)[0]._id, "660000000000000000000004");

      // Explicit oldest
      const resOldest = makeRes();
      await mod.handler({ query: { sortOrder: "oldest" } }, resOldest);
      assert.equal(resOldest.statusCode, 200);
      assert.deepEqual(capture.sortSpec, { createdAt: 1, _id: 1 });
      const oldList = mod.extract(resOldest.body);
      assert.deepEqual(
        oldList.map((r) => String(r._id)),
        [
          "660000000000000000000000", // legacy missing createdAt sorts first in asc
          "660000000000000000000001",
          "660000000000000000000002", // tie #2 < #3
          "660000000000000000000003",
          "660000000000000000000004",
        ],
      );

      // Unsupported sortOrder safely falls back to newest
      const resBad = makeRes();
      await mod.handler({ query: { sortOrder: "random_invalid" } }, resBad);
      assert.equal(resBad.statusCode, 200);
      assert.deepEqual(capture.sortSpec, { createdAt: -1, _id: -1 });

      // Array/object query pollution falls back safely to newest
      const resPolluted = makeRes();
      await mod.handler({ query: { sortOrder: ["oldest"] } }, resPolluted);
      assert.equal(resPolluted.statusCode, 200);
      assert.deepEqual(capture.sortSpec, { createdAt: -1, _id: -1 });

      // Existing query filter preservation
      if (mod.filterTest) {
        const resFiltered = makeRes();
        await mod.handler({ query: mod.filterTest.query }, resFiltered);
        assert.equal(resFiltered.statusCode, 200);
        assert.deepEqual(capture.sortSpec, { createdAt: 1, _id: 1 });
        mod.filterTest.checkFilter(capture.filter);
      }

      // Empty result handling
      currentDataset = [];
      const resEmpty = makeRes();
      await mod.handler({ query: { sortOrder: "oldest" } }, resEmpty);
      assert.equal(resEmpty.statusCode, 200);
      assert.deepEqual(mod.extract(resEmpty.body), []);

      // Legacy callers with undefined req.query
      const resNoReqQuery = makeRes();
      await mod.handler({}, resNoReqQuery);
      assert.equal(resNoReqQuery.statusCode, 200);
      assert.deepEqual(capture.sortSpec, { createdAt: -1, _id: -1 });
    } finally {
      mod.Model.find = origFind;
      Service.bulkWrite = origBulkWrite;
      Service.updateMany = origUpdateMany;
    }
  });
}

await test("Packages: server-side sort before skip/limit pagination, default newest, oldest, invalid fallback", async () => {
  const origFind = Package.find;
  const origCount = Package.countDocuments;
  const origInvFind = Invoice.find;
  try {
    const pkgFixtures = makeFixtures([
      { packageName: "Pkg 1", packageReference: "SPM/PKG/2026/01", status: "Active" },
      { packageName: "Pkg 2", packageReference: "SPM/PKG/2026/02", status: "Active" },
      { packageName: "Pkg 3", packageReference: "SPM/PKG/2026/03", status: "Active" },
      { packageName: "Pkg 4", packageReference: "SPM/PKG/2026/04", status: "Active" },
      { packageName: "Pkg Legacy", packageReference: "SPM/PKG/2025/01", status: "Active" },
    ]).map((doc) => ({ ...doc, toObject() { return { ...this }; } }));

    let callOrder = [];
    let capturedSort = null;
    Package.countDocuments = async () => pkgFixtures.length;
    Package.find = () => {
      let activeSort = null;
      let skipVal = 0;
      let limitVal = pkgFixtures.length;
      callOrder = [];
      const q = {
        populate() { return q; },
        sort(spec) {
          callOrder.push("sort");
          activeSort = spec;
          capturedSort = spec;
          return q;
        },
        skip(n) {
          callOrder.push("skip");
          skipVal = n;
          return q;
        },
        limit(n) {
          callOrder.push("limit");
          limitVal = n;
          return q;
        },
        then(resolve, reject) {
          const sorted = activeSort ? applySortSpec(pkgFixtures, activeSort) : [...pkgFixtures];
          const sliced = sorted.slice(skipVal, skipVal + limitVal);
          return Promise.resolve(sliced).then(resolve, reject);
        },
      };
      return q;
    };
    Invoice.find = () => makeMockQuery([]);

    // Default page 1, limit 2 -> newest 2 items across entire dataset
    const resDef = makeRes();
    await getAllPackages({ query: { page: "1", limit: "2" } }, resDef);
    assert.equal(resDef.statusCode, 200);
    assert.deepEqual(callOrder, ["sort", "skip", "limit"]);
    assert.deepEqual(capturedSort, { createdAt: -1, _id: -1 });
    assert.deepEqual(resDef.body.packages.map((p) => String(p._id)), [
      "660000000000000000000004",
      "660000000000000000000003",
    ]);

    // Oldest page 1, limit 2 -> earliest 2 items across entire dataset (legacy missing createdAt + #1)
    const resOld = makeRes();
    await getAllPackages({ query: { sortOrder: "oldest", page: "1", limit: "2" } }, resOld);
    assert.equal(resOld.statusCode, 200);
    assert.deepEqual(callOrder, ["sort", "skip", "limit"]);
    assert.deepEqual(capturedSort, { createdAt: 1, _id: 1 });
    assert.deepEqual(resOld.body.packages.map((p) => String(p._id)), [
      "660000000000000000000000",
      "660000000000000000000001",
    ]);

    // Oldest page 2, limit 2 -> tie-break #2 then #3
    const resOldP2 = makeRes();
    await getAllPackages({ query: { sortOrder: "oldest", page: "2", limit: "2" } }, resOldP2);
    assert.equal(resOldP2.statusCode, 200);
    assert.deepEqual(resOldP2.body.packages.map((p) => String(p._id)), [
      "660000000000000000000002",
      "660000000000000000000003",
    ]);

    // Unsupported sortOrder safely falls back to newest
    const resBad = makeRes();
    await getAllPackages({ query: { sortOrder: "invalid" } }, resBad);
    assert.equal(resBad.statusCode, 200);
    assert.deepEqual(capturedSort, { createdAt: -1, _id: -1 });
  } finally {
    Package.find = origFind;
    Package.countDocuments = origCount;
    Invoice.find = origInvFind;
  }
});

await test("All 7 frontend APIs pass sortOrder and all 7 pages render SortOrderSelect", async () => {
  const apiFiles = [
    "client/src/API/customerAPI.js",
    "client/src/API/invoiceAPI.js",
    "client/src/API/quotationAPI.js",
    "client/src/API/renewalAPI.js",
    "client/src/API/serviceAPI.js",
    "client/src/API/employeesAPI.js",
    "client/src/API/packageAPI.js",
  ];
  for (const rel of apiFiles) {
    const src = fs.readFileSync(path.join(repoRoot, rel), "utf8");
    assert.ok(src.includes("sortOrder"), `${rel} must send sortOrder query param`);
  }

  const pageFiles = [
    "client/src/Pages/Customers.jsx",
    "client/src/Pages/Invoices.jsx",
    "client/src/Pages/Quotations.jsx",
    "client/src/Pages/Renewals.jsx",
    "client/src/Pages/Services.jsx",
    "client/src/Pages/Employees.jsx",
    "client/src/Pages/Packages.jsx",
  ];
  for (const rel of pageFiles) {
    const src = fs.readFileSync(path.join(repoRoot, rel), "utf8");
    assert.ok(src.includes("<SortOrderSelect"), `${rel} must render SortOrderSelect`);
    assert.ok(src.includes("sortOrder"), `${rel} must read sortOrder from state`);
  }

  const sliceFiles = [
    "client/src/slices/customerSlice.js",
    "client/src/slices/invoiceSlice.js",
    "client/src/slices/quotationSlice.js",
    "client/src/slices/renewalSlice.js",
    "client/src/slices/serviceSlice.js",
    "client/src/slices/employeeSlice.js",
    "client/src/slices/packageSlice.js",
  ];
  for (const rel of sliceFiles) {
    const src = fs.readFileSync(path.join(repoRoot, rel), "utf8");
    assert.ok(src.includes("activeListRequestId"), `${rel} must guard stale list responses`);
    assert.ok(src.includes('sortOrder === "oldest"'), `${rel} must respect sortOrder on create`);
  }
});

console.log(`\nALL ${passed} SORTING TESTS PASSED!`);
