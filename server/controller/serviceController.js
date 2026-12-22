import mongoose from "mongoose";
import Service from "../model/serviceModel.js";
import Customer from "../model/customerModel.js";
import Employee from "../model/employeeModel.js";
import Invoice from "../model/invoiceModel.js";
import {
  calculateServiceDates,
  normalizeFrequency,
  isMultiDateFrequency,
  isOneTimeJobService,
  parseToUtcDate,
  pickNextServiceDate,
  recalculateUpcomingDatesFromIndex,
} from "../utils/serviceDateCalculator.js";
import { generateDocumentNumber } from "../utils/documentNumberService.js";
import { generateOneTimeJobDocx } from "../utils/docGenerator.js";
import { convertDocxToPdf } from "../utils/docxToPdf.js";
import { parsePaymentBasis } from "../utils/paymentBasisHelper.js";
import { executeBulkDelete } from "../utils/bulkDeleteHelper.js";
import { getCreatedAtSortSpec } from "../utils/sortHelper.js";

export const MAX_CUSTOM_FREQUENCY_LENGTH = 100;

export const sanitizeCustomFrequencyLabel = (rawValue) => {
  if (rawValue === undefined) {
    return { valid: true, value: undefined };
  }
  if (rawValue === null) {
    return { valid: true, value: "" };
  }
  if (typeof rawValue !== "string") {
    return {
      valid: false,
      error: "Custom Service Frequency (For Document) must be text.",
    };
  }
  const trimmed = rawValue.trim();
  if (trimmed.length > MAX_CUSTOM_FREQUENCY_LENGTH) {
    return {
      valid: false,
      error: `Custom Service Frequency (For Document) cannot exceed ${MAX_CUSTOM_FREQUENCY_LENGTH} characters.`,
    };
  }
  return { valid: true, value: trimmed };
};

export const getIndiaDateBoundaries = () => {
  const dateParts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const getPart = (type) =>
    dateParts.find((part) => part.type === type)?.value;

  const today = new Date(
    `${getPart("year")}-${getPart("month")}-${getPart("day")}T00:00:00.000Z`,
  );
  const tomorrow = new Date(today);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);

  return { today, tomorrow };
};

/**
 * Resolves the agreed service total amount, preserving `null` for undecided amounts
 * and distinguishing it from a confirmed ₹0 service.
 */
export const resolveAgreedServiceAmount = (doc) => {
  if (!doc) return null;
  const rawAmt = doc.amount;
  const rawTotal = doc.totalAmount;

  if (rawAmt !== null && rawAmt !== undefined && rawAmt !== "") {
    const n = Number(rawAmt);
    if (Number.isFinite(n)) {
      // Backward compatibility: legacy One Time Jobs that only set totalAmount > 0 while leaving amount 0
      if (n === 0 && rawTotal !== null && rawTotal !== undefined && Number(rawTotal) > 0) {
        return Number(rawTotal);
      }
      return n;
    }
  }

  if (rawTotal !== null && rawTotal !== undefined && rawTotal !== "" && Number(rawTotal) > 0) {
    const t = Number(rawTotal);
    if (Number.isFinite(t)) return t;
  }

  return null;
};

/**
 * Sorts paymentHistory chronologically and recalculates running balances,
 * paidAmount, balanceAmount, and paymentStatus consistently across all service types.
 */
export const recalculateServicePayments = (target, { forceLedgerSum = false } = {}) => {
  if (!target) return target;
  const total = resolveAgreedServiceAmount(target);
  const history = Array.isArray(target.paymentHistory) ? [...target.paymentHistory] : [];

  const sorted = history.sort((a, b) => {
    const ta = new Date(a.paymentDate || a.date || a.recordedAt || 0).getTime();
    const tb = new Date(b.paymentDate || b.date || b.recordedAt || 0).getTime();
    if (ta !== tb) return ta - tb;
    const ra = new Date(a.recordedAt || 0).getTime();
    const rb = new Date(b.recordedAt || 0).getTime();
    return ra - rb;
  });

  let runningPaid = 0;
  const normalizedHistory = sorted.map((entry) => {
    const plain = entry && typeof entry.toObject === "function" ? entry.toObject() : { ...entry };
    const amt = Number(plain.amount ?? plain.receivedAmount ?? 0);
    runningPaid += amt;
    const balAfter = total !== null ? Math.max(0, total - runningPaid) : 0;
    const pDate = plain.paymentDate || plain.date || plain.recordedAt || new Date();
    const pMode = plain.paymentMode || plain.mode || "Cash";
    const pNote = plain.note ?? plain.remark ?? "";

    return {
      ...plain,
      amount: amt,
      receivedAmount: amt,
      paymentDate: pDate,
      date: pDate,
      paymentMode: pMode,
      mode: pMode,
      transactionId: plain.transactionId || "",
      note: pNote,
      remark: pNote,
      balance: balAfter,
      balanceAfter: balAfter,
      recordedAt: plain.recordedAt || pDate,
    };
  });

  const effectivePaid =
    normalizedHistory.length > 0 || forceLedgerSum
      ? runningPaid
      : Number(target.paidAmount || 0);

  const effectiveBalance = total !== null ? Math.max(0, total - effectivePaid) : null;
  const effectiveStatus =
    total !== null && effectivePaid >= total && total > 0
      ? "Paid"
      : effectivePaid > 0
      ? "Partially Paid"
      : "Unpaid";

  target.totalAmount = total;
  target.paidAmount = effectivePaid;
  target.balanceAmount = effectiveBalance;
  target.paymentStatus = effectiveStatus;
  target.paymentHistory = normalizedHistory;

  if (isOneTimeJobService(target) && Array.isArray(target.serviceOccurrences) && target.serviceOccurrences.length > 0) {
    target.serviceOccurrences[0].paymentStatus = effectiveStatus;
    target.serviceOccurrences[0].amount = total !== null ? total : 0;
  }

  return target;
};

export const ensureUpcomingDates = (service) => {
  if (!service) return service;
  const doc = service.toObject ? service.toObject() : { ...service };
  const { today } = getIndiaDateBoundaries();

  if (isOneTimeJobService(doc)) {
    doc.upcomingServiceDates = [];
    doc.nextServiceDate = null;
  } else if (doc.serviceDate && doc.frequency) {
    if (Array.isArray(doc.upcomingServiceDates) && doc.upcomingServiceDates.length > 0) {
      const parsedUpcoming = doc.upcomingServiceDates
        .map((d) => parseToUtcDate(d))
        .filter(Boolean);
      doc.nextServiceDate = pickNextServiceDate(parsedUpcoming, today);
    } else {
      const { upcomingServiceDates, nextServiceDate } = calculateServiceDates(
        doc.serviceDate,
        doc.frequency,
        today
      );
      doc.upcomingServiceDates = upcomingServiceDates;
      doc.nextServiceDate = nextServiceDate;
    }
  }

  // Ensure consistent customerName on output
  if (!doc.customerName) {
    if (doc.customer && typeof doc.customer === "object") {
      doc.customerName = doc.customer.fullName || doc.customer.companyName || "";
    } else if (doc.customerSnapshot) {
      doc.customerName =
        doc.customerSnapshot.fullName ||
        doc.customerSnapshot.customerName ||
        doc.customerSnapshot.companyName ||
        "";
    }
  }

  // Normalize payment summary & ledger across ALL service types
  recalculateServicePayments(doc);
  doc.isAmountDecided = doc.totalAmount !== null && doc.totalAmount !== undefined;

  // Ensure One Time Job occurrence structure backward compatibility
  const isOneTime = isOneTimeJobService(doc);
  if (isOneTime) {
    if (!Array.isArray(doc.serviceOccurrences) || doc.serviceOccurrences.length === 0) {
      doc.serviceOccurrences = [
        {
          _id: "occ-1",
          serviceNo: "1st Service / One Time",
          occurrenceType: "1st-service",
          serviceDate: doc.serviceDate,
          serviceTime: doc.serviceTime || "",
          operatorName: doc.operatorName || (doc.employee?.fullName) || "",
          employee: doc.employee || null,
          amount: doc.totalAmount ?? doc.amount ?? 0,
          paymentStatus: doc.paymentStatus || "Unpaid",
          clientSignature: doc.clientSignature || "",
          remark: doc.remark || "",
        },
      ];
    }
  }

  return doc;
};

/**
 * Computes authoritative nextServiceDate, missing upcomingServiceDates, and status
 * updates for a service record using stored upcomingServiceDates when available
 * or calculateServiceDates when empty.
 */
export const computeAuthoritativeServiceSync = (srv, today, tomorrow) => {
  const todayMs = today.getTime();
  const tomorrowMs = tomorrow.getTime();
  const isOneTime = isOneTimeJobService(srv);

  let authNext = null;
  let authUpcoming = [];

  if (!isOneTime) {
    if (!srv.serviceDate || !srv.frequency) {
      return { skipped: true, updates: {}, authNext: null };
    }
    if (Array.isArray(srv.upcomingServiceDates) && srv.upcomingServiceDates.length > 0) {
      authUpcoming = srv.upcomingServiceDates
        .map((d) => parseToUtcDate(d))
        .filter(Boolean);
      authNext = pickNextServiceDate(authUpcoming, today);
    } else {
      const calculated = calculateServiceDates(
        srv.serviceDate,
        srv.frequency,
        today,
      );
      authNext = calculated?.nextServiceDate ?? null;
      authUpcoming = Array.isArray(calculated?.upcomingServiceDates)
        ? calculated.upcomingServiceDates
        : [];
    }
  }

  const existingNextMs = srv.nextServiceDate
    ? new Date(srv.nextServiceDate).getTime()
    : null;
  const authNextMs = authNext ? authNext.getTime() : null;

  const updates = {};

  if (
    (existingNextMs === null && authNextMs !== null) ||
    (existingNextMs !== null && authNextMs === null) ||
    (existingNextMs !== null &&
      authNextMs !== null &&
      (Number.isNaN(existingNextMs) || existingNextMs !== authNextMs))
  ) {
    updates.nextServiceDate = authNext;
  }

  if (isOneTime) {
    if (
      Array.isArray(srv.upcomingServiceDates) &&
      srv.upcomingServiceDates.length > 0
    ) {
      updates.upcomingServiceDates = [];
    }
  } else if (
    (!Array.isArray(srv.upcomingServiceDates) ||
      srv.upcomingServiceDates.length === 0) &&
    authUpcoming.length > 0
  ) {
    updates.upcomingServiceDates = authUpcoming;
  }

  const isTerminal = srv.status === "completed" || srv.status === "cancelled";
  if (!isTerminal) {
    let nextStatus = srv.status;
    if (authNextMs !== null) {
      if (authNextMs < todayMs) {
        nextStatus = "expired";
      } else if (authNextMs < tomorrowMs) {
        nextStatus = "due";
      } else if (srv.status === "expired" || srv.status === "due") {
        nextStatus = "active";
      }
    } else if (srv.status === "expired" || srv.status === "due") {
      // Restore records falsely marked expired/due due to stale/corrupted nextServiceDate
      const serviceDateObj = parseToUtcDate(srv.serviceDate);
      const serviceDateMs = serviceDateObj ? serviceDateObj.getTime() : null;
      if (serviceDateMs !== null && serviceDateMs >= todayMs) {
        nextStatus = "active";
      }
    }

    if (nextStatus && nextStatus !== srv.status) {
      updates.status = nextStatus;
    }
  }

  return { skipped: false, updates, authNext };
};

export const syncServiceStatuses = async (serviceId) => {
  const { today, tomorrow } = getIndiaDateBoundaries();

  const filter = {
    ...(serviceId ? { _id: serviceId } : {}),
    status: { $nin: ["completed", "cancelled"] },
  };

  const query = Service.find(filter);
  const services =
    query && typeof query.select === "function"
      ? await query.select(
          "_id frequency serviceDate nextServiceDate upcomingServiceDates status serviceType isOneTimeJob",
        )
      : await query;

  if (!Array.isArray(services) || services.length === 0) {
    return { inspected: 0, modified: 0 };
  }

  const bulkOps = [];

  for (const srv of services) {
    const { skipped, updates } = computeAuthoritativeServiceSync(
      srv,
      today,
      tomorrow,
    );
    if (skipped || Object.keys(updates).length === 0) {
      continue;
    }

    bulkOps.push({
      updateOne: {
        filter: { _id: srv._id },
        update: { $set: updates },
      },
    });
  }

  if (bulkOps.length > 0) {
    if (typeof Service.bulkWrite === "function") {
      await Service.bulkWrite(bulkOps);
    } else if (typeof Service.updateOne === "function") {
      for (const op of bulkOps) {
        await Service.updateOne(op.updateOne.filter, op.updateOne.update);
      }
    }
  }

  return { inspected: services.length, modified: bulkOps.length };
};

/**
 * Core service creation helper shared by createService and Package creation.
 * Supports optional Mongoose session for transactional multi-service creation.
 */
export const createServiceRecord = async (
  rawPayload,
  { customerDoc = null, user = null, session = null } = {},
) => {
  const createHttpError = (statusCode, message) => {
    const err = new Error(message);
    err.statusCode = statusCode;
    return err;
  };

  const payload = { ...rawPayload };

  if (payload.frequency) {
    payload.frequency = normalizeFrequency(payload.frequency);
  }

  const parsedBasis = parsePaymentBasis(payload.paymentBasis);
  if (!parsedBasis.valid) {
    throw createHttpError(400, parsedBasis.error);
  }
  if (parsedBasis.value) {
    payload.paymentBasis = parsedBasis.value;
  } else {
    delete payload.paymentBasis;
  }

  const isOneTime = payload.frequency === "one-time";

  if (isOneTime) {
    const parsedCustomFreq = sanitizeCustomFrequencyLabel(
      payload.customFrequencyLabel,
    );
    if (!parsedCustomFreq.valid) {
      throw createHttpError(400, parsedCustomFreq.error);
    }
    payload.customFrequencyLabel = parsedCustomFreq.value ?? "";
  } else {
    delete payload.customFrequencyLabel;
  }

  let existingCustomer = customerDoc || null;

  // Resolve customer if ID is provided and not already passed
  if (!existingCustomer && payload.customer && mongoose.Types.ObjectId.isValid(payload.customer)) {
    const custQuery = Customer.findById(payload.customer);
    if (session && typeof custQuery.session === "function") {
      custQuery.session(session);
    }
    existingCustomer = await custQuery;
    if (existingCustomer) {
      payload.customer = existingCustomer._id;
      if (!payload.customerName) {
        payload.customerName =
          existingCustomer.fullName || existingCustomer.companyName || "";
      }
    } else if (!isOneTime) {
      throw createHttpError(404, "Customer not found");
    } else {
      delete payload.customer;
    }
  } else if (existingCustomer) {
    payload.customer = existingCustomer._id;
    if (!payload.customerName) {
      payload.customerName =
        existingCustomer.fullName || existingCustomer.companyName || "";
    }
  } else if (payload.customer === "" || !payload.customer) {
    delete payload.customer;
  } else if (!mongoose.Types.ObjectId.isValid(payload.customer)) {
    delete payload.customer;
  }

  // Conditional Customer Validation
  if (isOneTime) {
    if (!payload.customerName || !String(payload.customerName).trim()) {
      throw createHttpError(400, "Customer name is required for One Time services");
    }
    payload.customerName = String(payload.customerName).trim();
  } else {
    // Non-one-time services strictly require an existing customer
    if (!payload.customer || !existingCustomer) {
      throw createHttpError(400, "Customer is required for recurring services");
    }
  }

  // Sanitize employee and operatorName fields
  if (payload.operatorName) {
    payload.operatorName = String(payload.operatorName).trim();
  }
  if (payload.employee && mongoose.Types.ObjectId.isValid(payload.employee)) {
    const empQuery = Employee.findById(payload.employee);
    if (session && typeof empQuery.session === "function") {
      empQuery.session(session);
    }
    const emp = await empQuery;
    if (emp && !payload.operatorName) {
      payload.operatorName = emp.fullName;
    } else if (!emp) {
      delete payload.employee;
    }
  } else if (payload.employee && !mongoose.Types.ObjectId.isValid(payload.employee)) {
    if (!payload.operatorName) {
      payload.operatorName = String(payload.employee).trim();
    }
    delete payload.employee;
  } else if (!payload.employee || payload.employee === "") {
    delete payload.employee;
  }

  // Sanitize amount (Optional: null = undecided, 0 = confirmed ₹0, >0 = agreed amount)
  const rawCreateAmount =
    payload.amount !== undefined ? payload.amount : payload.totalAmount;
  if (rawCreateAmount === undefined || rawCreateAmount === null || rawCreateAmount === "") {
    payload.amount = null;
    payload.totalAmount = null;
  } else {
    const parsedAmount = Number(rawCreateAmount);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
      throw createHttpError(400, "Service amount must be a valid non-negative number");
    }
    payload.amount = parsedAmount;
    payload.totalAmount = parsedAmount;
  }

  // Initialize payment tracking across ALL service types
  const initialPaid = Number(payload.paidAmount || 0);
  if (!Number.isFinite(initialPaid) || initialPaid < 0) {
    throw createHttpError(400, "Paid amount must be a valid non-negative number");
  }
  if (payload.totalAmount !== null && initialPaid > payload.totalAmount) {
    throw createHttpError(
      400,
      `Paid amount (₹${initialPaid}) cannot exceed total amount (₹${payload.totalAmount})`,
    );
  }

  payload.paidAmount = initialPaid;
  payload.balanceAmount =
    payload.totalAmount !== null
      ? Math.max(0, payload.totalAmount - initialPaid)
      : null;
  payload.paymentStatus =
    payload.totalAmount !== null &&
    payload.balanceAmount === 0 &&
    payload.totalAmount > 0
      ? "Paid"
      : initialPaid > 0
      ? "Partially Paid"
      : "Unpaid";

  if (
    initialPaid > 0 &&
    (!Array.isArray(payload.paymentHistory) || payload.paymentHistory.length === 0)
  ) {
    const recordedBy = user?._id;
    const recordedByName = user?.name || "";
    const balAfter = payload.balanceAmount ?? 0;
    const now = new Date();
    payload.paymentHistory = [
      {
        receivedAmount: initialPaid,
        amount: initialPaid,
        date: now,
        paymentDate: now,
        mode: payload.paymentMethod || "Cash",
        paymentMode: payload.paymentMethod || "Cash",
        balance: balAfter,
        balanceAfter: balAfter,
        remark: "Initial Payment",
        note: "Initial Payment",
        ...(recordedBy ? { recordedBy } : {}),
        recordedByName,
        recordedAt: now,
      },
    ];
  }

  // One Time Job preparation
  if (isOneTime) {
    // Requirement 2: Remove Description, Remark and Payment Details from One Time Job creation
    delete payload.desc;
    delete payload.remark;
    delete payload.paymentDetails;

    // Requirement 4A: Initialize 1st service entry (only ONE service entry required during initial creation)
    if (!Array.isArray(payload.serviceOccurrences) || payload.serviceOccurrences.length === 0) {
      payload.serviceOccurrences = [
        {
          serviceNo: "1st Service / One Time",
          occurrenceType: "1st-service",
          serviceDate: payload.serviceDate || new Date(),
          serviceTime: payload.serviceTime || "",
          operatorName: payload.operatorName || "",
          employee: payload.employee || null,
          amount: payload.totalAmount ?? 0,
          paymentStatus: payload.paymentStatus,
          clientSignature: payload.clientSignature || "",
          remark: "",
        },
      ];
    } else {
      payload.serviceOccurrences = payload.serviceOccurrences.map((occ) => {
        const cleanOcc = { ...occ };
        if (cleanOcc._id !== undefined) {
          if (
            !cleanOcc._id ||
            !mongoose.Types.ObjectId.isValid(cleanOcc._id) ||
            String(cleanOcc._id).startsWith("occ-")
          ) {
            delete cleanOcc._id;
          }
        }
        return cleanOcc;
      });
    }
  } else if (existingCustomer && existingCustomer.jobNo && !payload.jobNo) {
    payload.jobNo = existingCustomer.jobNo;
  }

  if (existingCustomer) {
    payload.customerSnapshot = {
      jobNo: existingCustomer.jobNo || existingCustomer.archivedJobNo || "",
      customerName: existingCustomer.fullName || existingCustomer.companyName || "",
      fullName: existingCustomer.fullName || "",
      companyName: existingCustomer.companyName || "",
      address: existingCustomer.address || payload.address || "",
      phone: existingCustomer.phone || payload.contactNumber || "",
      email: existingCustomer.email || "",
      gstNumber: existingCustomer.gstNumber || "",
      contactPerson: existingCustomer.contactPerson || payload.contactPerson || "",
      snapshotTakenAt: new Date(),
    };
  } else if (isOneTime) {
    payload.customerSnapshot = {
      jobNo: payload.jobNo || "",
      customerName: payload.customerName,
      fullName: payload.customerName,
      companyName: payload.customerSnapshot?.companyName || "",
      address: payload.address || payload.customerSnapshot?.address || "",
      phone: payload.contactNumber || payload.customerSnapshot?.phone || "",
      email: payload.customerSnapshot?.email || "",
      gstNumber: payload.customerSnapshot?.gstNumber || "",
      contactPerson: payload.contactPerson || payload.customerSnapshot?.contactPerson || "",
      snapshotTakenAt: new Date(),
    };
  }

  // Always ignore manual nextServiceDate inputs; schedule is auto-calculated
  delete payload.nextServiceDate;

  if (payload.serviceDate && payload.frequency) {
    const normalizedStart = parseToUtcDate(payload.serviceDate);
    if (normalizedStart) {
      payload.serviceDate = normalizedStart;
    }

    const { today } = getIndiaDateBoundaries();
    const { nextServiceDate, upcomingServiceDates } = calculateServiceDates(
      payload.serviceDate,
      payload.frequency,
      today,
    );
    payload.upcomingServiceDates = upcomingServiceDates;
    payload.nextServiceDate = isOneTime ? null : nextServiceDate;
  }

  const maxRetries = isOneTime ? 3 : 1;
  let newService;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    if (isOneTime) {
      const { documentNumber: jobNo } = await generateDocumentNumber(
        "ONE_TIME_JOB",
        session ? { session } : {},
      );
      payload.documentNumber = jobNo;
      payload.jobNo = jobNo;
      if (payload.customerSnapshot) {
        payload.customerSnapshot.jobNo = jobNo;
      }
    }

    try {
      newService = new Service(payload);
      await newService.save(session ? { session } : {});
      break;
    } catch (err) {
      if (isOneTime && err.code === 11000 && attempt < maxRetries) {
        console.warn(`Duplicate jobNo ${payload.jobNo} encountered, retrying (${attempt}/${maxRetries})...`);
        continue;
      }
      throw err;
    }
  }

  return newService;
};

// Create Service
export const createService = async (req, res) => {
  try {
    const newService = await createServiceRecord(req.body, {
      user: req.user || req.admin,
    });

    await newService.populate([
      { path: "customer", select: "fullName phone" },
      { path: "employee", select: "fullName role" },
      { path: "packageId", select: "packageReference packageName status isArchived" },
    ]);

    res.status(201).json({
      message: "Service Created",
      service: ensureUpcomingDates(newService),
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      message: error.message,
    });
  }
};

// Get All Services
export const getAllServices = async (req, res) => {
  try {
    await syncServiceStatuses();

    const sortSpec = getCreatedAtSortSpec(req?.query?.sortOrder);
    const services = await Service.find()
      .populate("customer", "fullName phone")
      .populate("employee", "fullName role")
      .populate("packageId", "packageReference packageName status isArchived")
      .sort(sortSpec);

    const mappedServices = services.map((s) => ensureUpcomingDates(s));

    res.status(200).json(mappedServices);
  } catch (error) {
    res.status(500).json({
      message: error.message,
    });
  }
};

// Get Single Service
export const getService = async (req, res) => {
  try {
    const id = req.params.id;

    await syncServiceStatuses(id);

    const oneService = await Service.findById(id)
      .populate("customer")
      .populate("employee", "fullName role phone")
      .populate("serviceOccurrences.employee", "fullName role phone")
      .populate("packageId", "packageReference packageName status isArchived");

    if (!oneService) {
      return res.status(404).json({
        message: "Service Not Found",
      });
    }

    res.status(200).json(ensureUpcomingDates(oneService));
  } catch (error) {
    res.status(500).json({
      message: error.message,
    });
  }
};

// Update Service
export const updateService = async (req, res) => {
  try {
    const payload = { ...req.body };

    if (payload.frequency) {
      payload.frequency = normalizeFrequency(payload.frequency);
    }

    const existingService = await Service.findById(req.params.id);
    if (!existingService) {
      return res.status(404).json({
        message: "Service Not Found",
      });
    }

    const existingIsOneTime = isOneTimeJobService(existingService);
    if (existingIsOneTime) {
      const hasIncomingFrequency =
        Object.hasOwn(payload, "frequency") &&
        payload.frequency !== undefined &&
        payload.frequency !== null &&
        String(payload.frequency).trim() !== "";

      if (
        hasIncomingFrequency &&
        normalizeFrequency(payload.frequency) !== "one-time"
      ) {
        return res.status(400).json({
          success: false,
          message:
            "Frequency cannot be changed for a One Time Job. System frequency must remain One Time Job.",
        });
      }

      // Preserve the existing system frequency for One Time Jobs
      payload.frequency = existingService.frequency;
    }

    let unsetFields = null;
    if (payload.paymentBasis !== undefined) {
      const parsedBasis = parsePaymentBasis(payload.paymentBasis);
      if (!parsedBasis.valid) {
        return res.status(400).json({
          message: parsedBasis.error,
        });
      }
      if (parsedBasis.value) {
        payload.paymentBasis = parsedBasis.value;
      } else {
        delete payload.paymentBasis;
        if (existingService.paymentBasis) {
          unsetFields = { paymentBasis: 1 };
        }
      }
    }

    const effectiveFreq = existingIsOneTime
      ? existingService.frequency
      : payload.frequency || existingService.frequency;
    const isOneTime = existingIsOneTime || effectiveFreq === "one-time";

    if (isOneTime) {
      if (Object.hasOwn(payload, "customFrequencyLabel")) {
        const parsedCustomFreq = sanitizeCustomFrequencyLabel(
          payload.customFrequencyLabel,
        );
        if (!parsedCustomFreq.valid) {
          return res.status(400).json({
            success: false,
            message: parsedCustomFreq.error,
          });
        }
        payload.customFrequencyLabel = parsedCustomFreq.value;
      }
    } else {
      delete payload.customFrequencyLabel;
    }

    // Conditional Customer Validation for Update
    if (isOneTime) {
      if (payload.customerName !== undefined) {
        if (!payload.customerName || !String(payload.customerName).trim()) {
          return res.status(400).json({
            message: "Customer name is required for One Time services",
          });
        }
        payload.customerName = String(payload.customerName).trim();
      } else if (!existingService.customerName && !existingService.customer) {
        return res.status(400).json({
          message: "Customer name is required for One Time services",
        });
      }

      // Handle customer field
      if (payload.customer && mongoose.Types.ObjectId.isValid(payload.customer)) {
        const existingCustomer = await Customer.findById(payload.customer);
        if (existingCustomer) {
          payload.customer = existingCustomer._id;
          if (!payload.customerName) {
            payload.customerName =
              existingCustomer.fullName || existingCustomer.companyName || "";
          }
          payload.customerSnapshot = {
            jobNo: existingCustomer.jobNo || existingCustomer.archivedJobNo || "",
            customerName: existingCustomer.fullName || existingCustomer.companyName || "",
            fullName: existingCustomer.fullName || "",
            companyName: existingCustomer.companyName || "",
            address: existingCustomer.address || payload.address || existingService.address || "",
            phone: existingCustomer.phone || payload.contactNumber || existingService.contactNumber || "",
            email: existingCustomer.email || "",
            gstNumber: existingCustomer.gstNumber || "",
            contactPerson: existingCustomer.contactPerson || payload.contactPerson || existingService.contactPerson || "",
            snapshotTakenAt: new Date(),
          };
        } else {
          payload.customer = null;
        }
      } else if (payload.customer === "" || payload.customer === null) {
        payload.customer = null;
        const effectiveCustName =
          payload.customerName ||
          existingService.customerName ||
          existingService.customerSnapshot?.fullName ||
          "";
        payload.customerSnapshot = {
          ...(existingService.customerSnapshot || {}),
          jobNo: existingService.jobNo || "",
          customerName: effectiveCustName,
          fullName: effectiveCustName,
          address: payload.address !== undefined ? payload.address : (existingService.address || ""),
          phone: payload.contactNumber !== undefined ? payload.contactNumber : (existingService.contactNumber || ""),
          contactPerson: payload.contactPerson !== undefined ? payload.contactPerson : (existingService.contactPerson || ""),
          snapshotTakenAt: new Date(),
        };
      } else if (payload.customer && !mongoose.Types.ObjectId.isValid(payload.customer)) {
        payload.customer = null;
      } else if (payload.customerName !== undefined || payload.address !== undefined || payload.contactNumber !== undefined) {
        if (!existingService.customer) {
          const effectiveCustName =
            payload.customerName ||
            existingService.customerName ||
            existingService.customerSnapshot?.fullName ||
            "";
          payload.customerSnapshot = {
            ...(existingService.customerSnapshot || {}),
            jobNo: existingService.jobNo || "",
            customerName: effectiveCustName,
            fullName: effectiveCustName,
            address: payload.address !== undefined ? payload.address : (existingService.address || ""),
            phone: payload.contactNumber !== undefined ? payload.contactNumber : (existingService.contactNumber || ""),
            contactPerson: payload.contactPerson !== undefined ? payload.contactPerson : (existingService.contactPerson || ""),
            snapshotTakenAt: new Date(),
          };
        }
      }
    } else {
      // Frequency is recurring (not one-time). Customer selection is mandatory!
      const targetCustomer =
        payload.customer !== undefined ? payload.customer : existingService.customer;

      if (!targetCustomer || targetCustomer === "") {
        return res.status(400).json({
          message: "Customer is required for recurring services",
        });
      }

      const idToCheck =
        typeof targetCustomer === "object" ? targetCustomer._id : targetCustomer;

      if (!mongoose.Types.ObjectId.isValid(idToCheck)) {
        return res.status(400).json({
          message: "Invalid Customer ID",
        });
      }

      const existingCustomer = await Customer.findById(idToCheck);
      if (!existingCustomer) {
        return res.status(404).json({
          message: "Customer not found",
        });
      }

      payload.customer = idToCheck;
      payload.customerSnapshot = {
        jobNo: existingCustomer.jobNo || existingCustomer.archivedJobNo || "",
        customerName: existingCustomer.fullName || existingCustomer.companyName || "",
        fullName: existingCustomer.fullName || "",
        companyName: existingCustomer.companyName || "",
        address: existingCustomer.address || payload.address || existingService.address || "",
        phone: existingCustomer.phone || payload.contactNumber || existingService.contactNumber || "",
        email: existingCustomer.email || "",
        gstNumber: existingCustomer.gstNumber || "",
        contactPerson: existingCustomer.contactPerson || payload.contactPerson || existingService.contactPerson || "",
        snapshotTakenAt: new Date(),
      };
    }

    // Sanitize employee and operatorName field
    if (payload.operatorName !== undefined) {
      payload.operatorName = String(payload.operatorName).trim();
    }
    if (payload.employee && !mongoose.Types.ObjectId.isValid(payload.employee)) {
      if (!payload.operatorName) {
        payload.operatorName = String(payload.employee).trim();
      }
      payload.employee = null;
    } else if (!payload.employee || payload.employee === "") {
      payload.employee = null;
    }

    // Sanitize jobNo field
    if (isOneTime) {
      if (typeof payload.jobNo === "string" && payload.jobNo.trim()) {
        payload.jobNo = payload.jobNo.trim();
        if (!payload.documentNumber) payload.documentNumber = payload.jobNo;
      } else if (!existingService.jobNo && !existingService.documentNumber) {
        // Auto-allocate atomic job number if service had none and is now one-time
        const { documentNumber: jobNo } = await generateDocumentNumber(
          "ONE_TIME_JOB"
        );
        payload.documentNumber = jobNo;
        payload.jobNo = jobNo;
      } else {
        // Retain existing jobNo if payload didn't specify one
        payload.jobNo = existingService.jobNo;
        payload.documentNumber = existingService.documentNumber || existingService.jobNo;
      }
    } else if (payload.jobNo === "") {
      // Omit empty jobNo on non-one-time services to prevent sparse index collision
      delete payload.jobNo;
    }

    // Unified amount & payment summary recalculation across ALL service types
    const hasAmountField =
      Object.hasOwn(payload, "amount") || Object.hasOwn(payload, "totalAmount");
    let resolvedTotal = resolveAgreedServiceAmount(existingService);

    if (hasAmountField) {
      const incomingAmtRaw = Object.hasOwn(payload, "amount")
        ? payload.amount
        : payload.totalAmount;
      if (incomingAmtRaw === undefined || incomingAmtRaw === null || incomingAmtRaw === "") {
        resolvedTotal = null;
        payload.amount = null;
        payload.totalAmount = null;
      } else {
        const parsedAmt = Number(incomingAmtRaw);
        if (!Number.isFinite(parsedAmt) || parsedAmt < 0) {
          return res.status(400).json({
            message: "Service amount must be a valid non-negative number",
          });
        }
        resolvedTotal = parsedAmt;
        payload.amount = parsedAmt;
        payload.totalAmount = parsedAmt;
      }
    } else {
      payload.totalAmount = resolvedTotal;
    }

    const baseHistory = Array.isArray(payload.paymentHistory)
      ? payload.paymentHistory
      : Array.isArray(existingService.paymentHistory)
      ? existingService.paymentHistory
      : [];

    if (baseHistory.length > 0 || hasAmountField || Object.hasOwn(payload, "paidAmount")) {
      const calcTarget = {
        frequency: effectiveFreq,
        amount: resolvedTotal,
        totalAmount: resolvedTotal,
        paidAmount:
          baseHistory.length > 0
            ? undefined
            : payload.paidAmount ?? existingService.paidAmount ?? 0,
        paymentHistory: baseHistory,
      };
      recalculateServicePayments(calcTarget, {
        forceLedgerSum: baseHistory.length > 0,
      });
      payload.paidAmount = calcTarget.paidAmount;
      payload.balanceAmount = calcTarget.balanceAmount;
      payload.paymentStatus = calcTarget.paymentStatus;
      if (baseHistory.length > 0) {
        payload.paymentHistory = calcTarget.paymentHistory;
      }
    }

    // Sanitize serviceOccurrences if provided
    if (Array.isArray(payload.serviceOccurrences)) {
      payload.serviceOccurrences = payload.serviceOccurrences.map((occ, idx) => {
        const cleanOcc = { ...occ };
        // Strip temporary client-generated IDs (e.g. "occ-1", "occ-...") and invalid ObjectIds so Mongoose generates valid ObjectIds
        if (cleanOcc._id !== undefined) {
          if (
            !cleanOcc._id ||
            !mongoose.Types.ObjectId.isValid(cleanOcc._id) ||
            String(cleanOcc._id).startsWith("occ-")
          ) {
            delete cleanOcc._id;
          }
        }
        if (cleanOcc.operatorName) {
          cleanOcc.operatorName = String(cleanOcc.operatorName).trim();
        }
        if (cleanOcc.employee && !mongoose.Types.ObjectId.isValid(cleanOcc.employee)) {
          if (!cleanOcc.operatorName) {
            cleanOcc.operatorName = String(cleanOcc.employee).trim();
          }
          cleanOcc.employee = null;
        } else if (!cleanOcc.employee || cleanOcc.employee === "") {
          cleanOcc.employee = null;
        }
        if (!cleanOcc.serviceDate || cleanOcc.serviceDate === "") {
          delete cleanOcc.serviceDate;
        }
        if (!cleanOcc.serviceNo) {
          const ordinal =
            idx === 0
              ? "1st Service / One Time"
              : idx === 1
              ? "2nd Service / Complaint"
              : idx === 2
              ? "3rd Service / Complaint"
              : `${idx + 1}th Service / Complaint`;
          cleanOcc.serviceNo = ordinal;
        }
        cleanOcc.amount = Number(cleanOcc.amount || 0);
        cleanOcc.paymentStatus = cleanOcc.paymentStatus || "Unpaid";
        return cleanOcc;
      });
    }

    // Always ignore manual nextServiceDate overrides during edits
    delete payload.nextServiceDate;

    const effectiveDate = payload.serviceDate || existingService.serviceDate;

    const existingStartUtc = parseToUtcDate(existingService.serviceDate);
    const incomingStartUtc =
      payload.serviceDate !== undefined ? parseToUtcDate(payload.serviceDate) : null;
    const serviceDateChanged = Boolean(
      incomingStartUtc &&
        (!existingStartUtc || incomingStartUtc.getTime() !== existingStartUtc.getTime())
    );

    const existingNormFreq = normalizeFrequency(existingService.frequency);
    const effectiveNormFreq = normalizeFrequency(effectiveFreq);
    const frequencyChanged = Boolean(
      payload.frequency && effectiveNormFreq !== existingNormFreq
    );

    if (incomingStartUtc) {
      payload.serviceDate = incomingStartUtc;
    }

    const { today, tomorrow } = getIndiaDateBoundaries();

    if (isOneTime) {
      payload.nextServiceDate = null;
      payload.upcomingServiceDates = [];
    } else if (serviceDateChanged || frequencyChanged) {
      const { nextServiceDate, upcomingServiceDates } = calculateServiceDates(
        incomingStartUtc || effectiveDate,
        effectiveFreq,
        today
      );
      payload.upcomingServiceDates = upcomingServiceDates;
      payload.nextServiceDate = nextServiceDate;
    } else if (Array.isArray(payload.upcomingServiceDates) && payload.upcomingServiceDates.length > 0) {
      const startUtc = parseToUtcDate(effectiveDate);
      const parsedUpcoming = [];
      const seenMs = new Set(startUtc ? [startUtc.getTime()] : []);

      for (const rawDate of payload.upcomingServiceDates) {
        const parsed = parseToUtcDate(rawDate);
        if (!parsed) {
          return res.status(400).json({
            message: "Invalid date in upcomingServiceDates.",
          });
        }
        const ms = parsed.getTime();
        if (seenMs.has(ms)) {
          return res.status(400).json({
            message: "Duplicate service dates are not allowed in upcomingServiceDates.",
          });
        }
        seenMs.add(ms);
        parsedUpcoming.push(parsed);
      }

      payload.upcomingServiceDates = parsedUpcoming;
      const authoritativeNext = pickNextServiceDate(parsedUpcoming, today);
      payload.nextServiceDate = authoritativeNext;

      const effectiveStatus = payload.status || existingService.status;
      if (
        effectiveStatus !== "completed" &&
        effectiveStatus !== "cancelled" &&
        authoritativeNext
      ) {
        const nextMs = authoritativeNext.getTime();
        if (nextMs < today.getTime()) {
          payload.status = "expired";
        } else if (nextMs < tomorrow.getTime()) {
          payload.status = "due";
        } else if (effectiveStatus === "expired" || effectiveStatus === "due") {
          payload.status = "active";
        }
      }
    } else {
      // Preserve existing historical upcomingServiceDates when serviceDate/frequency didn't change,
      // while healing nextServiceDate if stored value conflicts with authoritative schedule.
      delete payload.upcomingServiceDates;
      let authoritativeNext = null;
      if (
        Array.isArray(existingService.upcomingServiceDates) &&
        existingService.upcomingServiceDates.length > 0
      ) {
        const parsedExisting = existingService.upcomingServiceDates
          .map((d) => parseToUtcDate(d))
          .filter(Boolean);
        authoritativeNext = pickNextServiceDate(parsedExisting, today);
      } else {
        authoritativeNext = calculateServiceDates(
          effectiveDate,
          effectiveFreq,
          today
        ).nextServiceDate;
      }
      const existingNextUtc = parseToUtcDate(existingService.nextServiceDate);
      const existingTime = existingNextUtc ? existingNextUtc.getTime() : null;
      const authTime = authoritativeNext ? authoritativeNext.getTime() : null;
      if (existingTime !== authTime) {
        payload.nextServiceDate = authoritativeNext;
      }
    }

    const updateOperation = unsetFields
      ? { ...payload, $unset: unsetFields }
      : payload;

    const updatedService = await Service.findByIdAndUpdate(
      req.params.id,
      updateOperation,
      { returnDocument: "after", runValidators: true }
    )
      .populate("customer")
      .populate("employee", "fullName role phone")
      .populate("serviceOccurrences.employee", "fullName role phone");

    res.status(200).json({
      message: "Service Updated",
      service: ensureUpcomingDates(updatedService),
    });
  } catch (error) {
    res.status(500).json({
      message: error.message,
    });
  }
};

// Edit an individual upcoming service date with automatic recalculation of subsequent dates
export const updateServiceUpcomingDate = async (req, res) => {
  try {
    const { id } = req.params;
    const { index, newDate } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid service ID" });
    }

    const service = await Service.findById(id);
    if (!service) {
      return res.status(404).json({ success: false, message: "Service not found" });
    }

    if (isOneTimeJobService(service)) {
      return res.status(400).json({
        success: false,
        message: "One Time Job services do not have recurring upcoming dates",
      });
    }

    const { today, tomorrow } = getIndiaDateBoundaries();
    let currentUpcoming = Array.isArray(service.upcomingServiceDates)
      ? service.upcomingServiceDates.filter(Boolean)
      : [];

    if (currentUpcoming.length === 0 && service.serviceDate && service.frequency) {
      currentUpcoming = calculateServiceDates(
        service.serviceDate,
        service.frequency,
        today
      ).upcomingServiceDates;
    }

    const result = recalculateUpcomingDatesFromIndex(
      service.serviceDate,
      currentUpcoming,
      index,
      newDate,
      service.frequency,
      today
    );

    if (!result.valid) {
      return res.status(400).json({
        success: false,
        message: result.error,
      });
    }

    service.upcomingServiceDates = result.upcomingServiceDates;
    service.nextServiceDate = result.nextServiceDate;

    if (
      service.status !== "completed" &&
      service.status !== "cancelled" &&
      result.nextServiceDate
    ) {
      const nextMs = result.nextServiceDate.getTime();
      if (nextMs < today.getTime()) {
        service.status = "expired";
      } else if (nextMs < tomorrow.getTime()) {
        service.status = "due";
      } else if (service.status === "expired" || service.status === "due") {
        service.status = "active";
      }
    }

    await service.save();

    const populated = await Service.findById(id)
      .populate("customer")
      .populate("employee", "fullName role phone")
      .populate("serviceOccurrences.employee", "fullName role phone");

    return res.status(200).json({
      success: true,
      message: "Upcoming service date updated and subsequent dates recalculated",
      service: ensureUpcomingDates(populated),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

const validateServiceDeletion = async (serviceDoc) => {
  const linkedInvoice = await Invoice.findOne({
    services: serviceDoc._id,
    isDeleted: false,
  })
    .select("invoiceNumber")
    .lean();

  if (linkedInvoice) {
    return {
      canDelete: false,
      label: serviceDoc.serviceName || serviceDoc.jobNo || String(serviceDoc._id),
      reason: `Linked to active invoice ${linkedInvoice.invoiceNumber}`,
    };
  }

  const hasPayments =
    (Array.isArray(serviceDoc.paymentHistory) && serviceDoc.paymentHistory.length > 0) ||
    Number(serviceDoc.paidAmount || 0) > 0;

  if (hasPayments) {
    return {
      canDelete: false,
      label: serviceDoc.serviceName || serviceDoc.jobNo || String(serviceDoc._id),
      reason: "Cannot delete service with recorded payment transactions",
    };
  }

  return { canDelete: true };
};

// Delete Service
export const deleteService = async (req, res) => {
  try {
    const existing = await Service.findById(req.params.id);

    if (!existing) {
      return res.status(404).json({
        message: "Service Not Found",
      });
    }

    const check = await validateServiceDeletion(existing);
    if (!check.canDelete) {
      return res.status(400).json({
        message: check.reason,
      });
    }

    await Service.findByIdAndDelete(req.params.id);

    res.status(200).json({
      message: "Service Deleted",
    });
  } catch (error) {
    res.status(500).json({
      message: error.message,
    });
  }
};

// Bulk Delete Services (including One Time Jobs)
export const bulkDeleteServices = async (req, res) => {
  return executeBulkDelete({
    req,
    res,
    Model: Service,
    moduleName: "Services",
    entityLabel: "Service",
    validateItem: validateServiceDeletion,
    performDelete: async (doc, session) => {
      await Service.deleteOne({ _id: doc._id }, session ? { session } : {});
    },
  });
};

// Generate Service Paper DOCX
export const generateServiceDocx = async (req, res) => {
  try {
    const service = await Service.findById(req.params.id)
      .populate("customer")
      .populate("employee")
      .populate("serviceOccurrences.employee");

    if (!service) {
      return res.status(404).json({
        success: false,
        message: "Service not found",
      });
    }

    if (!isOneTimeJobService(service)) {
      return res.status(400).json({
        success: false,
        message: "Service Paper is only available for One Time Job services",
      });
    }

    const result = await generateOneTimeJobDocx(service);

    const jobNo = service.jobNo || `service-${service._id}`;
    const cleanJobNo = String(jobNo).replace(/[\\/:\*\?"<>\|]/g, "-");

    if (result.isPdfDirect) {
      const fileName = `${cleanJobNo}.pdf`;
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
      res.setHeader("Content-Length", result.buffer.length);
      return res.send(result.buffer);
    }

    const fileName = `${cleanJobNo}.docx`;

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.setHeader("Content-Length", result.buffer.length);

    return res.send(result.buffer);
  } catch (error) {
    console.error("Generate service DOCX error:", error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

// Generate Service Paper PDF
export const generateServicePdf = async (req, res) => {
  try {
    const service = await Service.findById(req.params.id)
      .populate("customer")
      .populate("employee")
      .populate("serviceOccurrences.employee");

    if (!service) {
      return res.status(404).json({
        success: false,
        message: "Service not found",
      });
    }

    if (!isOneTimeJobService(service)) {
      return res.status(400).json({
        success: false,
        message: "Service Paper is only available for One Time Job services",
      });
    }

    const docxResult = await generateOneTimeJobDocx(service);
    const pdfBuffer = docxResult.isPdfDirect
      ? docxResult.buffer
      : await convertDocxToPdf(docxResult.buffer);

    const jobNo = service.jobNo || `service-${service._id}`;
    const cleanJobNo = String(jobNo).replace(/[\\/:\*\?"<>\|]/g, "-");
    const fileName = `${cleanJobNo}.pdf`;

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${fileName}"`);
    res.setHeader("Content-Length", pdfBuffer.length);

    return res.send(pdfBuffer);
  } catch (error) {
    console.error("Generate service PDF error:", error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

// Record Payment across ALL Service Types
export const recordServicePayment = async (req, res) => {
  try {
    const { id } = req.params;
    const rawAmount = req.body.receivedAmount ?? req.body.amount;
    const rawDate = req.body.date ?? req.body.paymentDate;
    const rawMode = req.body.mode ?? req.body.paymentMode;
    const rawRemark = req.body.remark ?? req.body.note;
    const rawTxnId = req.body.transactionId ?? req.body.referenceId ?? "";
    const clientRequestId = req.body.clientRequestId ? String(req.body.clientRequestId).trim() : "";

    const amountNum = Number(rawAmount);
    if (!amountNum || amountNum <= 0 || Number.isNaN(amountNum)) {
      return res.status(400).json({
        success: false,
        message: "Payment amount must be greater than 0",
      });
    }

    const service = await Service.findById(id);
    if (!service) {
      return res.status(404).json({
        success: false,
        message: "Service not found",
      });
    }

    if (
      clientRequestId &&
      Array.isArray(service.paymentHistory) &&
      service.paymentHistory.some((p) => p.clientRequestId === clientRequestId)
    ) {
      const populatedDup = await Service.findById(id)
        .populate("customer")
        .populate("employee", "fullName role phone")
        .populate("serviceOccurrences.employee", "fullName role phone");
      return res.status(200).json({
        success: true,
        duplicate: true,
        message: "Payment already recorded",
        service: ensureUpcomingDates(populatedDup),
      });
    }

    const effectiveTotal = resolveAgreedServiceAmount(service);
    if (effectiveTotal === null) {
      return res.status(400).json({
        success: false,
        message: "Service amount is not decided yet. Please set the agreed amount before recording payments.",
      });
    }

    recalculateServicePayments(service);
    const currentPaid = Number(service.paidAmount ?? 0);
    const currentBalance = Math.max(0, effectiveTotal - currentPaid);

    if (amountNum > currentBalance) {
      return res.status(400).json({
        success: false,
        message: `Payment amount (₹${amountNum}) cannot exceed remaining balance (₹${currentBalance})`,
      });
    }

    const paymentDateVal = rawDate ? new Date(rawDate) : new Date();
    if (Number.isNaN(paymentDateVal.getTime())) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid payment date",
      });
    }

    const recordedBy = req.user?._id || req.admin?._id;
    const recordedByName = req.user?.name || req.admin?.name || "";

    const paymentEntry = {
      receivedAmount: amountNum,
      amount: amountNum,
      date: paymentDateVal,
      paymentDate: paymentDateVal,
      mode: rawMode || "Cash",
      paymentMode: rawMode || "Cash",
      transactionId: rawTxnId ? String(rawTxnId).trim() : "",
      balance: 0,
      balanceAfter: 0,
      remark: rawRemark ? String(rawRemark).trim() : "",
      note: rawRemark ? String(rawRemark).trim() : "",
      ...(recordedBy ? { recordedBy } : {}),
      recordedByName,
      ...(clientRequestId ? { clientRequestId } : {}),
      recordedAt: new Date(),
    };

    if (!Array.isArray(service.paymentHistory)) {
      service.paymentHistory = [];
    }
    service.paymentHistory.push(paymentEntry);
    recalculateServicePayments(service, { forceLedgerSum: true });

    await service.save();

    const populated = await Service.findById(id)
      .populate("customer")
      .populate("employee", "fullName role phone")
      .populate("serviceOccurrences.employee", "fullName role phone");

    return res.status(200).json({
      success: true,
      message: "Payment recorded successfully",
      service: ensureUpcomingDates(populated),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Update an individual payment entry on a service
export const updateServicePayment = async (req, res) => {
  try {
    const { id, paymentId } = req.params;
    const rawAmount = req.body.receivedAmount ?? req.body.amount;
    const rawDate = req.body.date ?? req.body.paymentDate;
    const rawMode = req.body.mode ?? req.body.paymentMode;
    const rawRemark = req.body.remark ?? req.body.note;
    const rawTxnId = req.body.transactionId ?? req.body.referenceId;

    const service = await Service.findById(id);
    if (!service) {
      return res.status(404).json({ success: false, message: "Service not found" });
    }

    const entryIndex = (service.paymentHistory || []).findIndex(
      (p) => String(p._id) === String(paymentId)
    );
    if (entryIndex === -1) {
      return res.status(404).json({ success: false, message: "Payment record not found" });
    }

    const existingEntry = service.paymentHistory[entryIndex];
    const newAmount =
      rawAmount !== undefined ? Number(rawAmount) : Number(existingEntry.amount ?? existingEntry.receivedAmount ?? 0);

    if (!newAmount || newAmount <= 0 || Number.isNaN(newAmount)) {
      return res.status(400).json({
        success: false,
        message: "Payment amount must be greater than 0",
      });
    }

    const effectiveTotal = resolveAgreedServiceAmount(service);
    const otherPaid = (service.paymentHistory || []).reduce((sum, p, idx) => {
      if (idx === entryIndex) return sum;
      return sum + Number(p.amount ?? p.receivedAmount ?? 0);
    }, 0);

    if (effectiveTotal !== null && otherPaid + newAmount > effectiveTotal) {
      const maxAllowed = Math.max(0, effectiveTotal - otherPaid);
      return res.status(400).json({
        success: false,
        message: `Updated payment amount (₹${newAmount}) cannot exceed remaining available balance (₹${maxAllowed})`,
      });
    }

    let paymentDateVal = existingEntry.paymentDate || existingEntry.date || new Date();
    if (rawDate !== undefined) {
      paymentDateVal = new Date(rawDate);
      if (Number.isNaN(paymentDateVal.getTime())) {
        return res.status(400).json({
          success: false,
          message: "Please provide a valid payment date",
        });
      }
    }

    const updatedMode = rawMode !== undefined ? rawMode || "Cash" : existingEntry.paymentMode || existingEntry.mode || "Cash";
    const updatedNote =
      rawRemark !== undefined ? String(rawRemark).trim() : existingEntry.note ?? existingEntry.remark ?? "";
    const updatedTxn =
      rawTxnId !== undefined ? String(rawTxnId).trim() : existingEntry.transactionId || "";

    service.paymentHistory[entryIndex].amount = newAmount;
    service.paymentHistory[entryIndex].receivedAmount = newAmount;
    service.paymentHistory[entryIndex].paymentDate = paymentDateVal;
    service.paymentHistory[entryIndex].date = paymentDateVal;
    service.paymentHistory[entryIndex].paymentMode = updatedMode;
    service.paymentHistory[entryIndex].mode = updatedMode;
    service.paymentHistory[entryIndex].transactionId = updatedTxn;
    service.paymentHistory[entryIndex].note = updatedNote;
    service.paymentHistory[entryIndex].remark = updatedNote;

    recalculateServicePayments(service, { forceLedgerSum: true });
    await service.save();

    const populated = await Service.findById(id)
      .populate("customer")
      .populate("employee", "fullName role phone")
      .populate("serviceOccurrences.employee", "fullName role phone");

    return res.status(200).json({
      success: true,
      message: "Payment updated successfully",
      service: ensureUpcomingDates(populated),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Delete an individual payment entry from a service
export const deleteServicePayment = async (req, res) => {
  try {
    const { id, paymentId } = req.params;

    const service = await Service.findById(id);
    if (!service) {
      return res.status(404).json({ success: false, message: "Service not found" });
    }

    const beforeCount = (service.paymentHistory || []).length;
    service.paymentHistory = (service.paymentHistory || []).filter(
      (p) => String(p._id) !== String(paymentId)
    );

    if (service.paymentHistory.length === beforeCount) {
      return res.status(404).json({ success: false, message: "Payment record not found" });
    }

    recalculateServicePayments(service, { forceLedgerSum: true });
    await service.save();

    const populated = await Service.findById(id)
      .populate("customer")
      .populate("employee", "fullName role phone")
      .populate("serviceOccurrences.employee", "fullName role phone");

    return res.status(200).json({
      success: true,
      message: "Payment deleted successfully",
      service: ensureUpcomingDates(populated),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
