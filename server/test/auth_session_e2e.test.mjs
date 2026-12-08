import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import cookieParser from "cookie-parser";
import { EventEmitter } from "node:events";
import dotenv from "dotenv";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";

dotenv.config({ path: path.resolve(process.cwd(), "server", ".env") });

import Admin from "../model/adminModel.js";
import AuditLog from "../model/auditLogModel.js";
import Customer from "../model/customerModel.js";
import adminRoutes from "../routes/adminRoute.js";
import customerRoutes from "../routes/customerRoute.js";
import authMiddleware from "../middleware/authMiddleware.js";
import {
  generateAccessToken,
  generateRefreshToken,
  getAccessTokenExpiry,
  getRefreshTokenExpiry,
  getRefreshTokenMaxAgeMs,
  hashToken,
  parseDurationToMs,
} from "../utils/generateTokens.js";

// Register synchronous extensionless-JS resolver for Vite-style imports in client/src
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !path.extname(specifier) &&
      context.parentURL?.includes("/client/src/")
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const candidate = path.resolve(parentDir, `${specifier}.js`);
      if (fs.existsSync(candidate)) {
        return { shortCircuit: true, url: pathToFileURL(candidate).href };
      }
    }
    return nextResolve(specifier, context);
  },
});

// Shim localStorage before importing authSlice
const storageMap = new Map();
globalThis.localStorage = {
  getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
  setItem: (k, v) => storageMap.set(k, String(v)),
  removeItem: (k) => storageMap.delete(k),
};

// Frontend modules under test (loaded after hook registration)
const { configureStore } = await import(
  "../../client/node_modules/@reduxjs/toolkit/dist/redux-toolkit.modern.mjs"
);
const { default: authReducer, logout } = await import("../../client/src/slices/authSlice.js");
const { default: invoiceReducer, fetchInvoices } = await import("../../client/src/slices/invoiceSlice.js");
const { default: quotationReducer, fetchQuotations } = await import("../../client/src/slices/quotationSlice.js");
const { default: renewalReducer, fetchRenewals } = await import("../../client/src/slices/renewalSlice.js");
const { default: employeeReducer, fetchEmployees } = await import("../../client/src/slices/employeeSlice.js");
const { default: customerReducer, fetchCustomerById } = await import("../../client/src/slices/customerSlice.js");
const {
  default: withFreshToken,
  attachAuthStore,
  ensureFreshAccessToken,
  isTokenExpiredOrExpiringSoon,
} = await import("../../client/src/utils/withFreshToken.js");

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  ✅ PASS: ${name}`);
}

const buildTestApp = () => {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use(cookieParser());
  app.use("/api/admin", adminRoutes);
  app.use("/api/secure-access", adminRoutes);
  app.use("/api/customers", authMiddleware, customerRoutes);
  return app;
};

const invokeHttp = (app, url, { method = "GET", body = undefined, headers = {} } = {}) =>
  new Promise((resolve, reject) => {
    const req = new EventEmitter();
    req.method = method;
    req.url = url;
    req.originalUrl = url;
    const normalizedHeaders = { "content-type": "application/json" };
    for (const [hk, hv] of Object.entries(headers || {})) {
      normalizedHeaders[hk.toLowerCase()] = hv;
    }
    req.headers = normalizedHeaders;
    req.body = body !== undefined ? JSON.parse(JSON.stringify(body)) : {};
    req.params = {};
    req.query = {};
    req.socket = { remoteAddress: "127.0.0.1" };
    req.connection = req.socket;

    const resHeaders = {};
    const res = {
      statusCode: 200,
      setHeader(k, v) {
        resHeaders[k.toLowerCase()] = v;
      },
      getHeader(k) {
        return resHeaders[k.toLowerCase()];
      },
      removeHeader(k) {
        delete resHeaders[k.toLowerCase()];
      },
      cookie(name, val, opts = {}) {
        const parts = [`${name}=${val}`];
        if (opts.maxAge !== undefined) parts.push(`Max-Age=${Math.floor(opts.maxAge / 1000)}`);
        if (opts.httpOnly) parts.push("HttpOnly");
        if (opts.secure) parts.push("Secure");
        if (opts.sameSite) parts.push(`SameSite=${opts.sameSite}`);
        if (opts.path) parts.push(`Path=${opts.path}`);
        const prev = resHeaders["set-cookie"] || [];
        resHeaders["set-cookie"] = [...(Array.isArray(prev) ? prev : [prev]), parts.join("; ")];
        return this;
      },
      clearCookie(name, opts = {}) {
        const parts = [`${name}=`, "Max-Age=0"];
        if (opts.httpOnly) parts.push("HttpOnly");
        if (opts.secure) parts.push("Secure");
        if (opts.sameSite) parts.push(`SameSite=${opts.sameSite}`);
        if (opts.path) parts.push(`Path=${opts.path}`);
        const prev = resHeaders["set-cookie"] || [];
        resHeaders["set-cookie"] = [...(Array.isArray(prev) ? prev : [prev]), parts.join("; ")];
        return this;
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(data) {
        resolve({ status: this.statusCode, data, headers: resHeaders });
        return this;
      },
      send(data) {
        resolve({ status: this.statusCode, data, headers: resHeaders });
        return this;
      },
    };

    app.handle(req, res, (err) => {
      if (err) reject(err);
      else resolve({ status: res.statusCode, data: null, headers: resHeaders });
    });
  });

const extractCookieValue = (setCookieArr, name) => {
  if (!Array.isArray(setCookieArr)) return null;
  for (const raw of setCookieArr) {
    if (raw.startsWith(`${name}=`)) {
      return raw.split(";")[0].slice(name.length + 1);
    }
  }
  return null;
};

console.log("================================================================================");
console.log("  AUTHENTICATION & 30-DAY REFRESH TOKEN E2E VERIFICATION SUITE                  ");
console.log("================================================================================\n");

await test("1. Production env and token expiry utilities enforce 15m access / 30d refresh", async () => {
  assert.equal(getAccessTokenExpiry(), "15m");
  assert.equal(getRefreshTokenExpiry(), "30d");
  assert.equal(getRefreshTokenMaxAgeMs(), 30 * 24 * 60 * 60 * 1000);
  assert.equal(parseDurationToMs("15m"), 15 * 60 * 1000);
  assert.equal(parseDurationToMs("30d"), 30 * 24 * 60 * 60 * 1000);

  const envContent = fs.readFileSync(path.resolve(process.cwd(), "server", ".env"), "utf8");
  assert.ok(envContent.includes("ACCESS_TOKEN_EXPIRY=15m"));
  assert.ok(envContent.includes("REFRESH_TOKEN_EXPIRY=30d"));
  assert.ok(envContent.includes("MAX_SESSION_HOURS=720"));

  const access = generateAccessToken({ _id: "u1", role: "admin", email: "a@b.com", tokenVersion: 0 });
  const refresh = generateRefreshToken({ _id: "u1", role: "admin", tokenVersion: 0 });
  const decAccess = jwt.decode(access);
  const decRefresh = jwt.decode(refresh);
  assert.equal(decAccess.exp - decAccess.iat, 15 * 60);
  assert.equal(decRefresh.exp - decRefresh.iat, 30 * 24 * 60 * 60);
});

await test("2. Full backend auth lifecycle: Login, Cross-site cookies, Expired Access -> Refresh -> Retry, Rotation, Reuse, Logout, Multi-Device & Restart", async () => {
  const orig = {
    adminFindOne: Admin.findOne,
    adminFindById: Admin.findById,
    auditCreate: AuditLog.create,
    custFind: Customer.find,
  };

  const userId = new mongoose.Types.ObjectId();
  const passwordHash = await bcrypt.hash("SecurePass123!", 10);
  const dbUsers = new Map([
    [
      String(userId),
      {
        _id: userId,
        name: "Samarth Admin",
        email: "admin@samarth.test",
        phone: "9999999999",
        password: passwordHash,
        role: "admin",
        isActive: true,
        isVerified: true,
        tokenVersion: 0,
        failedLoginAttempts: 0,
        lockoutUntil: null,
        refreshToken: null,
        refreshTokenHash: null,
        sessionExpiresAt: null,
        sessions: [],
        createdAt: new Date(),
      },
    ],
  ]);

  const hydrateUser = (raw) => {
    if (!raw) return null;
    const obj = {
      ...raw,
      sessions: (raw.sessions || []).map((s) => ({ ...s })),
      async save() {
        const persisted = { ...this };
        delete persisted.save;
        dbUsers.set(String(this._id), persisted);
        return this;
      },
    };
    return obj;
  };

  Admin.findOne = async (q) => {
    for (const u of dbUsers.values()) {
      if (q?.email && u.email === q.email) return hydrateUser(u);
    }
    return null;
  };
  Admin.findById = (id) => {
    const fn = async () => hydrateUser(dbUsers.get(String(id)) || null);
    const q = {
      select() {
        return q;
      },
      then(res, rej) {
        return fn().then(res, rej);
      },
    };
    return q;
  };
  AuditLog.create = async () => ({});
  Customer.find = () => ({
    sort: async () => [{ _id: "c1", fullName: "Test Customer" }],
  });

  try {
    let app = buildTestApp();

    // 2a. Login in cross-site HTTPS production context -> SameSite=none; Secure; HttpOnly; Max-Age=30d
    const loginRes = await invokeHttp(app, "/api/admin/login", {
      method: "POST",
      headers: {
        origin: "https://spmdashboard.cloud",
        "x-forwarded-proto": "https",
      },
      body: { email: "admin@samarth.test", password: "SecurePass123!" },
    });
    assert.equal(loginRes.status, 200);
    assert.ok(loginRes.data.accessToken);
    const cookieHeader = loginRes.headers["set-cookie"]?.[0] || "";
    assert.ok(cookieHeader.includes("HttpOnly"), "Cookie is HttpOnly");
    assert.ok(cookieHeader.includes("Secure"), "Cookie is Secure on HTTPS");
    assert.ok(cookieHeader.includes("SameSite=none"), "Cookie uses SameSite=none for cross-site HTTPS");
    assert.ok(cookieHeader.includes(`Max-Age=${30 * 24 * 60 * 60}`), "Cookie Max-Age matches 30d");

    const deviceARefresh1 = extractCookieValue(loginRes.headers["set-cookie"], "refreshToken");
    assert.ok(deviceARefresh1);

    // 2b. Login on Device B -> does NOT invalidate Device A's session!
    const deviceBLogin = await invokeHttp(app, "/api/admin/login", {
      method: "POST",
      headers: { "user-agent": "MobileBrowser/1.0" },
      body: { email: "admin@samarth.test", password: "SecurePass123!" },
    });
    assert.equal(deviceBLogin.status, 200);
    const deviceBRefresh1 = extractCookieValue(deviceBLogin.headers["set-cookie"], "refreshToken");
    assert.notEqual(deviceBRefresh1, deviceARefresh1);
    assert.equal(dbUsers.get(String(userId)).sessions.length, 2, "Both Device A and Device B sessions tracked");

    // 2c. Expired access token returns 401 on protected endpoint
    const expiredAccess = jwt.sign(
      { adminId: userId, id: userId, role: "admin", tokenVersion: 0 },
      process.env.ACCESS_TOKEN_SECRET,
      { expiresIn: -10 },
    );
    const expiredCall = await invokeHttp(app, "/api/customers", {
      headers: { Authorization: `Bearer ${expiredAccess}` },
    });
    assert.equal(expiredCall.status, 401);
    assert.equal(expiredCall.data.message, "Access token expired");

    // 2d. Backend restart simulation (fresh Express app instance) -> Device A refresh succeeds!
    app = buildTestApp();
    const refreshARes = await invokeHttp(app, "/api/admin/refresh", {
      method: "POST",
      headers: { Cookie: `refreshToken=${deviceARefresh1}` },
    });
    assert.equal(refreshARes.status, 200);
    const newAccessA = refreshARes.data.accessToken;
    const deviceARefresh2 = extractCookieValue(refreshARes.headers["set-cookie"], "refreshToken");
    assert.ok(newAccessA && deviceARefresh2 && deviceARefresh2 !== deviceARefresh1);

    // 2e. Retried API request with new accessToken succeeds
    const retriedCall = await invokeHttp(app, "/api/customers", {
      headers: { Authorization: `Bearer ${newAccessA}` },
    });
    assert.equal(retriedCall.status, 200);
    assert.equal(retriedCall.data.length, 1);

    // 2f. Device B's refresh still works independently after Device A refreshed!
    const refreshBRes = await invokeHttp(app, "/api/admin/refresh", {
      method: "POST",
      headers: { Cookie: `refreshToken=${deviceBRefresh1}` },
    });
    assert.equal(refreshBRes.status, 200);
    const deviceBRefresh2 = extractCookieValue(refreshBRes.headers["set-cookie"], "refreshToken");

    // 2g. Logout on Device B revokes ONLY Device B; Device A remains active!
    const logoutBRes = await invokeHttp(app, "/api/admin/logout", {
      method: "POST",
      headers: { Cookie: `refreshToken=${deviceBRefresh2}` },
    });
    assert.equal(logoutBRes.status, 200);
    const afterLogoutBRefresh = await invokeHttp(app, "/api/admin/refresh", {
      method: "POST",
      headers: { Cookie: `refreshToken=${deviceBRefresh2}` },
    });
    assert.equal(afterLogoutBRefresh.status, 401, "Logged-out Device B token rejected");

    const stillWorksA = await invokeHttp(app, "/api/admin/refresh", {
      method: "POST",
      headers: { Cookie: `refreshToken=${deviceARefresh2}` },
    });
    assert.equal(stillWorksA.status, 200, "Device A session preserved when Device B logs out");
    const deviceARefresh3 = extractCookieValue(stillWorksA.headers["set-cookie"], "refreshToken");

    // 2h. Expired & tampered refresh tokens are rejected cleanly
    const expiredRefresh = jwt.sign(
      { adminId: userId, id: userId, role: "admin", tokenVersion: 0, sessionId: "x" },
      process.env.REFRESH_TOKEN_SECRET,
      { expiresIn: -5 },
    );
    const expRefRes = await invokeHttp(app, "/api/admin/refresh", {
      method: "POST",
      headers: { Cookie: `refreshToken=${expiredRefresh}` },
    });
    assert.equal(expRefRes.status, 401);

    const tamperedRes = await invokeHttp(app, "/api/admin/refresh", {
      method: "POST",
      headers: { Cookie: `refreshToken=${deviceARefresh3}tampered` },
    });
    assert.equal(tamperedRes.status, 401);

    // 2i. Refresh token reuse detection -> presenting consumed deviceARefresh2 revokes all sessions
    const reuseRes = await invokeHttp(app, "/api/admin/refresh", {
      method: "POST",
      headers: { Cookie: `refreshToken=${deviceARefresh2}` },
    });
    assert.equal(reuseRes.status, 401);
    assert.ok(reuseRes.data.message.includes("Token reuse detected"));
    assert.equal(dbUsers.get(String(userId)).tokenVersion, 1);

    // 2j. Legacy pre-deployment session migration without forced logout
    const legacyUser = dbUsers.get(String(userId));
    const legacyRefresh = generateRefreshToken(legacyUser);
    legacyUser.tokenVersion = 1;
    legacyUser.sessions = [];
    legacyUser.refreshTokenHash = hashToken(legacyRefresh);
    legacyUser.sessionExpiresAt = new Date(Date.now() + 60 * 60 * 1000);
    dbUsers.set(String(userId), legacyUser);

    const legacyRes = await invokeHttp(app, "/api/admin/refresh", {
      method: "POST",
      headers: { Cookie: `refreshToken=${legacyRefresh}` },
    });
    assert.equal(legacyRes.status, 200, "Pre-deployment active session seamlessly migrated");
    assert.equal(dbUsers.get(String(userId)).sessions.length, 1);
  } finally {
    Admin.findOne = orig.adminFindOne;
    Admin.findById = orig.adminFindById;
    AuditLog.create = orig.auditCreate;
    Customer.find = orig.custFind;
  }
});

await test("3. Frontend refresh synchronization: concurrent 401s, browser reload, transient network resilience & loop prevention", async () => {
  storageMap.clear();

  const makeJwt = (expOffsetSec, tag = "initial") => {
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(
      JSON.stringify({ id: "u1", tag, exp: Math.floor(Date.now() / 1000) + expOffsetSec }),
    ).toString("base64url");
    return `${header}.${payload}.sig`;
  };

  const expiredToken = makeJwt(-60, "expired");
  const freshToken = makeJwt(900, "fresh");
  const adminObj = { id: "u1", name: "Admin", role: "admin" };

  localStorage.setItem("accessToken", expiredToken);
  localStorage.setItem("admin", JSON.stringify(adminObj));

  assert.equal(isTokenExpiredOrExpiringSoon(expiredToken, 30), true);
  assert.equal(isTokenExpiredOrExpiringSoon(freshToken, 30), false);

  const origFetch = globalThis.fetch;
  let refreshCalls = 0;
  let refreshMode = "SUCCESS";

  globalThis.fetch = async (url, opts = {}) => {
    if (String(url).endsWith("/admin/refresh")) {
      refreshCalls++;
      await new Promise((r) => setTimeout(r, 25));
      if (refreshMode === "NETWORK_ERROR") {
        throw new TypeError("Failed to fetch");
      }
      if (refreshMode === "AUTH_FAILURE") {
        return {
          ok: false,
          status: 401,
          async json() {
            return { success: false, message: "Invalid or expired refresh token" };
          },
        };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            success: true,
            accessToken: freshToken,
            admin: adminObj,
          };
        },
      };
    }

    const authHeader = opts?.headers?.Authorization || "";
    if (!authHeader.includes(freshToken)) {
      return {
        ok: false,
        status: 401,
        async json() {
          return { success: false, message: "Access token expired" };
        },
      };
    }

    return {
      ok: true,
      status: 200,
      async json() {
        if (String(url).includes("/invoices")) return { invoices: [{ _id: "inv1" }] };
        if (String(url).includes("/quotations")) return { quotations: [{ _id: "q1" }] };
        if (String(url).includes("/renewals")) return { renewals: [{ _id: "r1" }] };
        if (String(url).includes("/employees")) return [{ _id: "e1" }];
        if (String(url).includes("/customers")) return { _id: "c1" };
        return { ok: true };
      },
    };
  };

  try {
    const testStore = configureStore({
      reducer: {
        auth: authReducer,
        customer: customerReducer,
        invoice: invoiceReducer,
        quotation: quotationReducer,
        renewal: renewalReducer,
        employee: employeeReducer,
      },
      preloadedState: {
        auth: {
          user: adminObj,
          token: expiredToken,
          loading: false,
          error: null,
          success: true,
        },
      },
    });
    attachAuthStore(testStore);

    // 3a. Simulate 5 simultaneous requests across slices with expired accessToken (proactive path) -> ONLY 1 refresh call!
    refreshCalls = 0;
    const results = await Promise.all([
      testStore.dispatch(fetchInvoices()),
      testStore.dispatch(fetchQuotations()),
      testStore.dispatch(fetchRenewals()),
      testStore.dispatch(fetchEmployees()),
      testStore.dispatch(fetchCustomerById("c1")),
    ]);

    assert.equal(refreshCalls, 1, "5 simultaneous expired-token requests triggered ONLY ONE refresh call");
    for (const r of results) {
      assert.equal(r.meta.requestStatus, "fulfilled", `Thunk ${r.type} succeeded after refresh`);
    }
    assert.equal(testStore.getState().auth.token, freshToken);
    assert.equal(localStorage.getItem("accessToken"), freshToken);

    // 3a-bis. Simulate 5 simultaneous reactive HTTP 401 responses (e.g., server clock skew / early invalidation)
    const staleServerToken = makeJwt(600, "stale-on-server");
    const freshToken2 = makeJwt(900, "fresh-2");
    let expectedToken = freshToken2;
    const prevFetch = globalThis.fetch;
    globalThis.fetch = async (url, opts = {}) => {
      if (String(url).endsWith("/admin/refresh")) {
        refreshCalls++;
        await new Promise((r) => setTimeout(r, 25));
        return {
          ok: true,
          status: 200,
          async json() {
            return { success: true, accessToken: expectedToken, admin: adminObj };
          },
        };
      }
      const authHeader = opts?.headers?.Authorization || "";
      if (!authHeader.includes(expectedToken)) {
        return {
          ok: false,
          status: 401,
          async json() {
            return { success: false, message: "Access token expired" };
          },
        };
      }
      return prevFetch(url, { ...opts, headers: { ...opts.headers, Authorization: `Bearer ${freshToken}` } });
    };

    const store401 = configureStore({
      reducer: {
        auth: authReducer,
        customer: customerReducer,
        invoice: invoiceReducer,
        quotation: quotationReducer,
        renewal: renewalReducer,
        employee: employeeReducer,
      },
      preloadedState: {
        auth: { user: adminObj, token: staleServerToken, loading: false, error: null, success: true },
      },
    });
    attachAuthStore(store401);
    localStorage.setItem("accessToken", staleServerToken);
    refreshCalls = 0;

    const reactiveResults = await Promise.all([
      store401.dispatch(fetchInvoices()),
      store401.dispatch(fetchQuotations()),
      store401.dispatch(fetchRenewals()),
      store401.dispatch(fetchEmployees()),
      store401.dispatch(fetchCustomerById("c1")),
    ]);
    assert.equal(refreshCalls, 1, "5 simultaneous HTTP 401 responses triggered ONLY ONE refresh call");
    for (const r of reactiveResults) {
      assert.equal(r.meta.requestStatus, "fulfilled", `Reactive 401 thunk ${r.type} succeeded after refresh`);
    }
    assert.equal(store401.getState().auth.token, freshToken2);
    globalThis.fetch = prevFetch;
    attachAuthStore(testStore);
    localStorage.setItem("accessToken", freshToken);

    // 3b. Temporary network failure during refresh MUST NOT log user out
    refreshCalls = 0;
    refreshMode = "NETWORK_ERROR";
    let netErr = null;
    try {
      await ensureFreshAccessToken(null, freshToken);
    } catch (e) {
      netErr = e;
    }
    assert.ok(netErr?.isTransient, "Marked as transient network error");
    assert.equal(testStore.getState().auth.token, freshToken, "User NOT logged out on transient network error");
    assert.equal(localStorage.getItem("accessToken"), freshToken);

    // 3c. Loop prevention: if retried request STILL returns 401 even after refresh, no infinite loop
    refreshCalls = 0;
    refreshMode = "SUCCESS";
    let apiAttempts = 0;
    let loopErr = null;
    try {
      await withFreshToken(
        { dispatch: testStore.dispatch, getState: testStore.getState },
        async () => {
          apiAttempts++;
          throw new Error("Access token expired");
        },
      );
    } catch (e) {
      loopErr = e;
    }
    assert.ok(loopErr);
    assert.equal(apiAttempts, 2, "Executed initial attempt + at most 1 retry (no infinite loop)");
    assert.equal(refreshCalls, 1, "Executed only 1 refresh during failed retry");

    // 3d. Genuine 401 refresh failure DOES log user out cleanly
    refreshCalls = 0;
    refreshMode = "AUTH_FAILURE";
    let authFailErr = null;
    try {
      await ensureFreshAccessToken(null, freshToken);
    } catch (e) {
      authFailErr = e;
    }
    assert.ok(authFailErr?.isAuthFailure);
    assert.equal(testStore.getState().auth.token, null, "User logged out on revoked/expired refresh token");
    assert.equal(localStorage.getItem("accessToken"), null);

    // Clean logout action test
    testStore.dispatch(logout());
    assert.equal(testStore.getState().auth.user, null);
  } finally {
    globalThis.fetch = origFetch;
  }
});

console.log(`\n🎉 ALL ${passed} AUTH & SESSION E2E TESTS PASSED SUCCESSFULLY!`);
