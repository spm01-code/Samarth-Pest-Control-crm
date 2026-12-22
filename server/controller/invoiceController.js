import mongoose from "mongoose";
import Invoice from "../model/invoiceModel.js";
import Customer from "../model/customerModel.js";
import Service from "../model/serviceModel.js";
import CompanySetting from "../model/companySettingModel.js";
import {
  generateInvoiceDocx,
  normalizeDate,
  normalizeBillingPeriod,
  amountToWordsCore,
} from "../utils/docGenerator.js";
import { convertDocxToPdf } from "../utils/docxToPdf.js";
import { generateDocumentNumber } from "../utils/documentNumberService.js";
import { executeBulkDelete } from "../utils/bulkDeleteHelper.js";
import { getCreatedAtSortSpec } from "../utils/sortHelper.js";
import {
  ACTIVE_INVOICE_FILTER,
  findActiveInvoiceByNormalizedNumber,
} from "../utils/invoiceNumberHelper.js";
import logAuditEvent from "../utils/auditLogger.js";

const roundCurrency = (val) =>
  Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;

const inFlightGenerationKeys = new Set();

/**
 * Resolves a stored GST percentage or infers it from stored tax amount / subtotal
 * (supports imported invoices that only saved tax amounts).
 */
export const resolveInvoiceTaxRate = (invoice, pctField, amtField) => {
  const storedPct = Number(invoice?.tax?.[pctField] || 0);
  if (Number.isFinite(storedPct) && storedPct > 0) {
    return storedPct;
  }
  const storedAmt = Number(invoice?.tax?.[amtField] || 0);
  const storedSub = Number(invoice?.subtotal || 0);
  if (Number.isFinite(storedAmt) && storedAmt > 0 && Number.isFinite(storedSub) && storedSub > 0) {
    return roundCurrency((storedAmt / storedSub) * 100);
  }
  return 0;
};

/**
 * Shared authoritative invoice tax and grand-total calculator.
 * Enforces mutual exclusivity between IGST (inter-state) and CGST+SGST (intra-state).
 */
export const calculateInvoiceTaxTotals = ({
  subtotal,
  invoiceType = "GST",
  cgstPercentage = 0,
  sgstPercentage = 0,
  igstPercentage = 0,
}) => {
  const safeSubtotal = roundCurrency(subtotal);
  if (invoiceType === "NON_GST") {
    return {
      subtotal: safeSubtotal,
      tax: {
        cgstPercentage: 0,
        cgstAmount: 0,
        sgstPercentage: 0,
        sgstAmount: 0,
        igstPercentage: 0,
        igstAmount: 0,
      },
      totalTax: 0,
      totalAmount: safeSubtotal,
    };
  }

  const rawCgst = Number(cgstPercentage || 0);
  const rawSgst = Number(sgstPercentage || 0);
  const rawIgst = Number(igstPercentage || 0);

  const isInterState = rawIgst > 0;
  const cgstRate = isInterState ? 0 : rawCgst;
  const sgstRate = isInterState ? 0 : rawSgst;
  const igstRate = isInterState ? rawIgst : 0;

  const cgstAmount = roundCurrency((safeSubtotal * cgstRate) / 100);
  const sgstAmount = roundCurrency((safeSubtotal * sgstRate) / 100);
  const igstAmount = roundCurrency((safeSubtotal * igstRate) / 100);
  const totalTax = roundCurrency(cgstAmount + sgstAmount + igstAmount);
  const totalAmount = roundCurrency(safeSubtotal + totalTax);

  return {
    subtotal: safeSubtotal,
    tax: {
      cgstPercentage: cgstRate,
      cgstAmount,
      sgstPercentage: sgstRate,
      sgstAmount,
      igstPercentage: igstRate,
      igstAmount,
    },
    totalTax,
    totalAmount,
  };
};

const MAX_INVOICE_AMOUNT = 999999999999.99;
const MAX_CLIENT_REQUEST_ID_LENGTH = 128;
const CURRENCY_REGEX = /^\d+(\.\d{1,2})?$/;
const STRICT_ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00(?:\.\d{1,3})?Z)?$/;
const STRICT_DMY_DATE_REGEX = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

const parseStrictCurrencyAmount = (
  rawValue,
  label = "Amount",
  { allowZero = true } = {},
) => {
  if (
    rawValue === undefined ||
    rawValue === null ||
    typeof rawValue === "boolean" ||
    typeof rawValue === "object"
  ) {
    return {
      valid: false,
      message: `${label} must be a valid numeric amount.`,
    };
  }
  const str = String(rawValue).trim();
  if (!str) {
    return {
      valid: false,
      message: `${label} is required and cannot be blank.`,
    };
  }
  if (!CURRENCY_REGEX.test(str)) {
    return {
      valid: false,
      message: `${label} must be a valid non-negative number with at most 2 decimal places (no scientific notation).`,
    };
  }
  const num = Number(str);
  if (!Number.isFinite(num) || num < 0 || (!allowZero && num <= 0)) {
    return {
      valid: false,
      message: `${label} must be a valid ${allowZero ? "non-negative" : "positive"} number.`,
    };
  }
  if (num > MAX_INVOICE_AMOUNT) {
    return {
      valid: false,
      message: `${label} exceeds the maximum supported value.`,
    };
  }
  return { valid: true, value: roundCurrency(num) };
};

const parseStrictTaxRate = (rawValue, label = "Tax percentage") => {
  if (
    rawValue === undefined ||
    rawValue === null ||
    typeof rawValue === "boolean" ||
    typeof rawValue === "object"
  ) {
    return {
      valid: false,
      message: `${label} must be a valid numeric percentage.`,
    };
  }
  const str = String(rawValue).trim();
  if (!str) {
    return {
      valid: false,
      message: `${label} cannot be blank.`,
    };
  }
  if (!CURRENCY_REGEX.test(str)) {
    return {
      valid: false,
      message: `${label} must be a valid number between 0 and 100 with at most 2 decimal places.`,
    };
  }
  const num = Number(str);
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    return {
      valid: false,
      message: `${label} must be between 0 and 100.`,
    };
  }
  return { valid: true, value: num };
};

const parseStrictOptionalString = (rawValue, label, { maxLength = 5000 } = {}) => {
  if (rawValue === undefined || rawValue === null) {
    return { valid: true, value: "" };
  }
  if (typeof rawValue !== "string") {
    return {
      valid: false,
      message: `${label} must be a text value.`,
    };
  }
  const trimmed = rawValue.trim();
  if (trimmed.length > maxLength) {
    return {
      valid: false,
      message: `${label} cannot exceed ${maxLength} characters.`,
    };
  }
  return { valid: true, value: trimmed };
};

const isValidYearBounds = (y) => Number.isInteger(y) && y >= 1900 && y <= 2100;

const parseStrictDateOnly = (rawValue) => {
  if (rawValue === undefined || rawValue === null) {
    return null;
  }
  if (rawValue instanceof Date) {
    if (Number.isNaN(rawValue.getTime())) return null;
    const isUtcMidnight =
      rawValue.getUTCHours() === 0 &&
      rawValue.getUTCMinutes() === 0 &&
      rawValue.getUTCSeconds() === 0 &&
      rawValue.getUTCMilliseconds() === 0;
    const y = isUtcMidnight ? rawValue.getUTCFullYear() : rawValue.getFullYear();
    const m = isUtcMidnight ? rawValue.getUTCMonth() : rawValue.getMonth();
    const d = isUtcMidnight ? rawValue.getUTCDate() : rawValue.getDate();
    if (!isValidYearBounds(y)) return null;
    return new Date(Date.UTC(y, m, d, 0, 0, 0, 0));
  }
  if (typeof rawValue !== "string") {
    return null;
  }
  const str = rawValue.trim();
  if (!str) return null;

  const isoMatch = str.match(STRICT_ISO_DATE_REGEX);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (!isValidYearBounds(y) || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const check = new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0));
    if (
      check.getUTCFullYear() !== y ||
      check.getUTCMonth() !== m - 1 ||
      check.getUTCDate() !== d
    ) {
      return null;
    }
    return check;
  }

  const dmyMatch = str.match(STRICT_DMY_DATE_REGEX);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (!isValidYearBounds(y) || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const check = new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0));
    if (
      check.getUTCFullYear() !== y ||
      check.getUTCMonth() !== m - 1 ||
      check.getUTCDate() !== d
    ) {
      return null;
    }
    return check;
  }

  return null;
};

const populateInvoiceQuery = (query) =>
  query
    .populate("customer")
    .populate("services")
    .populate("generatedBy", "-password -refreshToken")
    .populate("generatedFromInvoice", "invoiceNumber invoiceDate totalAmount isDeleted");

const buildGenerationHistory = async (invoiceDoc) => {
  if (!invoiceDoc?._id) {
    return { generatedFrom: null, generatedInvoices: [] };
  }

  let generatedFrom = null;
  const rawParent = invoiceDoc.generatedFromInvoice;
  if (rawParent) {
    const isPopulatedParent =
      typeof rawParent === "object" &&
      !(rawParent instanceof mongoose.Types.ObjectId) &&
      (Object.hasOwn(rawParent, "invoiceNumber") || Object.hasOwn(rawParent, "isDeleted"));
    if (isPopulatedParent && rawParent._id) {
      generatedFrom = {
        _id: rawParent._id,
        invoiceNumber: rawParent.invoiceNumber || null,
        invoiceDate: rawParent.invoiceDate || null,
        totalAmount: rawParent.totalAmount ?? null,
        isDeleted: Boolean(rawParent.isDeleted),
        isAvailable: !rawParent.isDeleted && Boolean(rawParent.invoiceNumber),
      };
    } else if (mongoose.isValidObjectId(rawParent)) {
      const parentDoc = await Invoice.findById(rawParent)
        .select("_id invoiceNumber invoiceDate totalAmount isDeleted")
        .lean();
      if (parentDoc) {
        generatedFrom = {
          _id: parentDoc._id,
          invoiceNumber: parentDoc.invoiceNumber || null,
          invoiceDate: parentDoc.invoiceDate || null,
          totalAmount: parentDoc.totalAmount ?? null,
          isDeleted: Boolean(parentDoc.isDeleted),
          isAvailable: !parentDoc.isDeleted && Boolean(parentDoc.invoiceNumber),
        };
      } else {
        generatedFrom = {
          _id: rawParent,
          invoiceNumber: null,
          isDeleted: true,
          isAvailable: false,
        };
      }
    }
  }

  const generatedInvoices = await Invoice.find({
    generatedFromInvoice: invoiceDoc._id,
    isDeleted: false,
  })
    .select(
      "_id invoiceNumber invoiceDate dueDate totalAmount paymentStatus status generationType createdAt",
    )
    .sort({ createdAt: -1 })
    .lean();

  return {
    generatedFrom,
    generatedInvoices: Array.isArray(generatedInvoices) ? generatedInvoices : [],
  };
};

export const numberToWords = (amount) => amountToWordsCore(amount);

// ==========================
// CREATE INVOICE
// ==========================

export const createInvoice = async (req, res) => {
  try {
    const {
      customerId,
      services = [],
      customServices = [],
      invoiceType = "GST",

      workOrderNumber,
      workOrderDate,

      gstNumber,
      particulars,
      premisesTreated,
      treatmentType,
      hsnCode,
      sacCode,
      amountInWords,

      cgstPercentage,
      sgstPercentage,
      igstPercentage,

      notes,
      dueDate,
      billingPeriod,
      contractPeriod,
    } = req.body;

    if (!customerId) {
      return res.status(400).json({
        success: false,
        message: "Customer ID is required",
      });
    }

    if (!mongoose.isValidObjectId(customerId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Customer ID",
      });
    }

    const validServices = Array.isArray(services) ? services.filter(id => mongoose.isValidObjectId(id)) : [];
    const validCustomServices = Array.isArray(customServices)
      ? customServices.filter(cs => cs && cs.serviceName && Number(cs.amount) >= 0)
      : [];

    if (validServices.length === 0 && validCustomServices.length === 0) {
      return res.status(400).json({
        success: false,
        message: "At least one service (existing or custom) is required",
      });
    }

    const customer = await Customer.findById(customerId);

    if (!customer) {
      return res.status(404).json({
        success: false,
        message: "Customer not found",
      });
    }

    const serviceDocs = validServices.length > 0
      ? await Service.find({
          _id: { $in: validServices },
          customer: customerId,
        })
      : [];

    if (validServices.length > 0 && serviceDocs.length !== validServices.length) {
      return res.status(400).json({
        success: false,
        message: "One or more selected services do not belong to this customer",
      });
    }

    // Duplicate Invoice Protection (Requirement 9 & 19):
    // Re-check if an active invoice already exists for any of the selected services.
    if (validServices.length > 0) {
      const existingInvoice = await Invoice.findOne({
        services: { $in: validServices },
        isDeleted: false,
      })
        .populate("customer")
        .populate("services")
        .populate("generatedBy", "-password -refreshToken");

      if (existingInvoice) {
        return res.status(200).json({
          success: true,
          isExisting: true,
          message: "An invoice already exists for this service",
          invoice: existingInvoice,
        });
      }
    }

    const existingSubtotal = serviceDocs.reduce(
      (sum, service) => sum + Number(service.amount || 0),
      0,
    );

    const customSubtotal = validCustomServices.reduce(
      (sum, cs) => sum + Number(cs.amount || 0),
      0,
    );

    const subtotal = existingSubtotal + customSubtotal;

    if (!["GST", "NON_GST"].includes(invoiceType)) {
      return res
        .status(400)
        .json({
          success: false,
          message: "Invoice type must be GST or NON_GST",
        });
    }

    const {
      tax: calculatedTax,
      totalTax,
      totalAmount,
    } = calculateInvoiceTaxTotals({
      subtotal,
      invoiceType,
      cgstPercentage,
      sgstPercentage,
      igstPercentage,
    });
    const {
      cgstPercentage: cgstRate,
      cgstAmount,
      sgstPercentage: sgstRate,
      sgstAmount,
      igstPercentage: igstRate,
      igstAmount,
    } = calculatedTax;

    // Resolve default HSN / SAC codes from Company Settings for GST invoices
    const isGstInvoice = invoiceType === "GST";
    let resolvedHsnCode = "";
    let resolvedSacCode = "";
    if (isGstInvoice) {
      if (hsnCode && String(hsnCode).trim()) {
        resolvedHsnCode = String(hsnCode).trim();
      }
      if (sacCode && String(sacCode).trim()) {
        resolvedSacCode = String(sacCode).trim();
      }
      if (!resolvedHsnCode || !resolvedSacCode) {
        const companySettings = await CompanySetting.findOne();
        if (companySettings) {
          if (!resolvedHsnCode && companySettings.defaultHsnCode) {
            resolvedHsnCode = companySettings.defaultHsnCode.trim();
          }
          if (!resolvedSacCode && companySettings.defaultSacCode) {
            resolvedSacCode = companySettings.defaultSacCode.trim();
          }
        }
      }
    }

    let invoice;
    const maxRetries = 3;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const { documentNumber: invoiceNumber } = await generateDocumentNumber(
        "INVOICE",
        { invoiceType }
      );

      try {
        invoice = await Invoice.create({
          invoiceNumber,

          invoiceDate: new Date(),

          invoiceType,

          dueDate,

          billingPeriod: normalizeBillingPeriod(billingPeriod, new Date()),
          contractPeriod,

          customer: customer._id,

          customerSnapshot: {
            jobNo: customer.jobNo || customer.archivedJobNo || "",
            fullName: customer.fullName || "",
            companyName: customer.companyName || "",
            address: customer.address || "",
            phone: customer.phone || "",
            email: customer.email || "",
            gstNumber: customer.gstNumber || "",
            contactPerson: customer.contactPerson || "",
            snapshotTakenAt: new Date(),
          },

          services: serviceDocs.map((service) => service._id),

          customServices: validCustomServices.map((cs) => ({
            serviceName: cs.serviceName,
            amount: Number(cs.amount),
            desc: cs.desc || "",
            serviceDate: cs.serviceDate || new Date(),
          })),

          workOrderNumber,
          workOrderDate,

          gstNumber: isGstInvoice ? gstNumber : "",

          particulars,

          premisesTreated,
          treatmentType,

          hsnCode: resolvedHsnCode,
          sacCode: resolvedSacCode,

          tax: {
            cgstPercentage: cgstRate,
            cgstAmount,

            sgstPercentage: sgstRate,
            sgstAmount,

            igstPercentage: igstRate,
            igstAmount,
          },

          subtotal,

          totalTax,

          totalAmount,

          amountInWords:
            amountInWords?.trim() || `Rupees ${numberToWords(totalAmount)} Only`,

          balanceAmount: totalAmount,

          notes,

          generatedBy: req.admin._id,
        });

        break;
      } catch (createErr) {
        const isDuplicateInvoiceNumber =
          createErr.code === 11000 &&
          (createErr.keyPattern?.invoiceNumber ||
            (createErr.message && createErr.message.includes("invoiceNumber")));

        if (isDuplicateInvoiceNumber && attempt < maxRetries) {
          console.warn(
            `Invoice number collision on "${invoiceNumber}", retrying attempt ${attempt + 1}/${maxRetries}...`
          );
          continue;
        }

        throw createErr;
      }
    }

    const populatedInvoice = await invoice.populate([
      {
        path: "customer",
      },
      {
        path: "services",
      },
      {
        path: "generatedBy",
        select: "-password -refreshToken",
      },
    ]);

    res.status(201).json({
      success: true,
      invoice: populatedInvoice,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// ==========================
// GENERATE NEXT INVOICE (MANUAL COPY FROM EXISTING INVOICE)
// ==========================

export const generateNextInvoice = async (req, res) => {
  const body =
    req.body && typeof req.body === "object" && !Array.isArray(req.body)
      ? req.body
      : {};

  // Reject malformed non-object request body if explicitly provided
  if (
    req.body !== undefined &&
    (req.body === null || typeof req.body !== "object" || Array.isArray(req.body))
  ) {
    return res.status(400).json({
      success: false,
      message: "Request body must be a JSON object.",
    });
  }

  // Strict clientRequestId / Idempotency-Key validation (BUG-04)
  const hasBodyReqId = Object.hasOwn(body, "clientRequestId");
  const rawHeaderReqId = req.headers?.["idempotency-key"];
  let clientRequestId = "";

  if (hasBodyReqId && body.clientRequestId !== undefined) {
    if (typeof body.clientRequestId !== "string") {
      return res.status(400).json({
        success: false,
        message: "clientRequestId must be a valid string.",
      });
    }
    const trimmed = body.clientRequestId.trim();
    if (trimmed.length > MAX_CLIENT_REQUEST_ID_LENGTH) {
      return res.status(400).json({
        success: false,
        message: `clientRequestId cannot exceed ${MAX_CLIENT_REQUEST_ID_LENGTH} characters.`,
      });
    }
    clientRequestId = trimmed;
  } else if (rawHeaderReqId !== undefined) {
    if (typeof rawHeaderReqId !== "string") {
      return res.status(400).json({
        success: false,
        message: "Idempotency-Key header must be a valid string.",
      });
    }
    const trimmed = rawHeaderReqId.trim();
    if (trimmed.length > MAX_CLIENT_REQUEST_ID_LENGTH) {
      return res.status(400).json({
        success: false,
        message: `Idempotency-Key header cannot exceed ${MAX_CLIENT_REQUEST_ID_LENGTH} characters.`,
      });
    }
    clientRequestId = trimmed;
  }

  const lockKey = clientRequestId ? `${req.params.invoiceId}:${clientRequestId}` : "";
  let acquiredLock = false;

  try {
    const { invoiceId } = req.params;

    if (!mongoose.isValidObjectId(invoiceId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid source invoice ID",
      });
    }

    // Duplicate-submission / idempotency protection (BUG-03)
    if (clientRequestId) {
      const existingGenerated = await populateInvoiceQuery(
        Invoice.findOne({
          generationRequestId: clientRequestId,
          isDeleted: false,
        }),
      );
      if (existingGenerated) {
        return res.status(200).json({
          success: true,
          duplicate: true,
          message: "Invoice was already generated for this request.",
          invoice: existingGenerated,
        });
      }

      if (inFlightGenerationKeys.has(lockKey)) {
        return res.status(409).json({
          success: false,
          message: "Invoice generation is already in progress. Please wait.",
        });
      }
      inFlightGenerationKeys.add(lockKey);
      acquiredLock = true;
    }

    // 1. Fetch trusted source invoice from MongoDB
    const sourceInvoice = await Invoice.findOne({
      _id: invoiceId,
      ...ACTIVE_INVOICE_FILTER,
    });

    if (!sourceInvoice) {
      return res.status(404).json({
        success: false,
        message: "Source invoice not found",
      });
    }

    // 2. Block generating from Cancelled source invoices (BUG-10)
    if (
      sourceInvoice.status === "Cancelled" ||
      sourceInvoice.paymentStatus === "Cancelled"
    ) {
      return res.status(400).json({
        success: false,
        message: "Cannot generate a new invoice from a cancelled invoice.",
      });
    }

    // 3. Validate mandatory editable dates (BUG-08: strict anchored date-only parsing, 1900-2100)
    const invoiceDateInput = Object.hasOwn(body, "invoiceDate")
      ? body.invoiceDate
      : sourceInvoice.invoiceDate;
    const dueDateInput = Object.hasOwn(body, "dueDate")
      ? body.dueDate
      : sourceInvoice.dueDate;

    const parsedInvoiceDate = parseStrictDateOnly(invoiceDateInput);
    if (!parsedInvoiceDate) {
      return res.status(400).json({
        success: false,
        message: "A valid Invoice Date (YYYY-MM-DD, year 1900–2100) is required.",
      });
    }

    const parsedDueDate = parseStrictDateOnly(dueDateInput);
    if (!parsedDueDate) {
      return res.status(400).json({
        success: false,
        message: "A valid Due Date (YYYY-MM-DD, year 1900–2100) is required.",
      });
    }

    if (parsedDueDate.getTime() < parsedInvoiceDate.getTime()) {
      return res.status(400).json({
        success: false,
        message: "Due Date cannot be earlier than Invoice Date.",
      });
    }

    // 4. Validate invoice type
    let effectiveInvoiceType = sourceInvoice.invoiceType || "GST";
    if (Object.hasOwn(body, "invoiceType")) {
      if (typeof body.invoiceType !== "string") {
        return res.status(400).json({
          success: false,
          message: "Invoice type must be GST or NON_GST",
        });
      }
      effectiveInvoiceType = body.invoiceType.trim();
    }

    if (!["GST", "NON_GST"].includes(effectiveInvoiceType)) {
      return res.status(400).json({
        success: false,
        message: "Invoice type must be GST or NON_GST",
      });
    }

    // 5. Strict subtotal validation (BUG-02 & BUG-07)
    const rawSubtotal = Object.hasOwn(body, "subtotal")
      ? body.subtotal
      : sourceInvoice.subtotal;
    const parsedSubResult = parseStrictCurrencyAmount(rawSubtotal, "Invoice amount (subtotal)", {
      allowZero: true,
    });
    if (!parsedSubResult.valid) {
      return res.status(400).json({
        success: false,
        message: parsedSubResult.message,
      });
    }
    const effectiveSubtotal = parsedSubResult.value;

    // 6. Strict tax rate validation (BUG-02) & ADV-22 (no stale NON_GST tax rates!)
    const sourceWasNonGst = sourceInvoice.invoiceType === "NON_GST";
    const switchingNonGstToGst =
      sourceWasNonGst && effectiveInvoiceType === "GST";

    const resolveRateParam = (pctField, amtField) => {
      if (Object.hasOwn(body, pctField)) {
        const parsed = parseStrictTaxRate(body[pctField], pctField);
        if (!parsed.valid) return parsed;
        return { valid: true, value: parsed.value };
      }
      if (switchingNonGstToGst) {
        // Never inherit stale tax percentages/amounts from an old NON_GST record
        return { valid: true, value: 0 };
      }
      return {
        valid: true,
        value: resolveInvoiceTaxRate(sourceInvoice, pctField, amtField),
      };
    };

    const cgstRes = resolveRateParam("cgstPercentage", "cgstAmount");
    if (!cgstRes.valid) {
      return res.status(400).json({ success: false, message: cgstRes.message });
    }
    const sgstRes = resolveRateParam("sgstPercentage", "sgstAmount");
    if (!sgstRes.valid) {
      return res.status(400).json({ success: false, message: sgstRes.message });
    }
    const igstRes = resolveRateParam("igstPercentage", "igstAmount");
    if (!igstRes.valid) {
      return res.status(400).json({ success: false, message: igstRes.message });
    }

    const {
      tax: calculatedTax,
      totalTax,
      totalAmount,
    } = calculateInvoiceTaxTotals({
      subtotal: effectiveSubtotal,
      invoiceType: effectiveInvoiceType,
      cgstPercentage: cgstRes.value,
      sgstPercentage: sgstRes.value,
      igstPercentage: igstRes.value,
    });

    // 7. Strict text field validation (BUG-05: prevent object/array "[object Object]" coercion)
    const textFieldDefs = [
      { key: "workOrderNumber", label: "Work Order Number", maxLength: 200 },
      { key: "gstNumber", label: "Customer GST Number", maxLength: 50 },
      { key: "billingPeriod", label: "Billing Period", maxLength: 200 },
      { key: "contractPeriod", label: "Contract Period", maxLength: 200 },
      { key: "premisesTreated", label: "Premises Treated", maxLength: 1000 },
      { key: "treatmentType", label: "Treatment Type", maxLength: 500 },
      { key: "hsnCode", label: "HSN Code", maxLength: 50 },
      { key: "sacCode", label: "SAC Code", maxLength: 50 },
      { key: "particulars", label: "Particulars", maxLength: 5000 },
      { key: "notes", label: "Notes", maxLength: 5000 },
      { key: "amountInWords", label: "Amount In Words", maxLength: 500 },
    ];
    const validatedText = {};
    for (const def of textFieldDefs) {
      if (Object.hasOwn(body, def.key)) {
        const parsedText = parseStrictOptionalString(body[def.key], def.label, {
          maxLength: def.maxLength,
        });
        if (!parsedText.valid) {
          return res.status(400).json({
            success: false,
            message: parsedText.message,
          });
        }
        validatedText[def.key] = parsedText.value;
      }
    }

    let resolvedWorkOrderDate = sourceInvoice.workOrderDate || undefined;
    if (Object.hasOwn(body, "workOrderDate")) {
      if (
        body.workOrderDate === null ||
        body.workOrderDate === undefined ||
        (typeof body.workOrderDate === "string" && body.workOrderDate.trim() === "")
      ) {
        resolvedWorkOrderDate = undefined;
      } else {
        const parsedWoDate = parseStrictDateOnly(body.workOrderDate);
        if (!parsedWoDate) {
          return res.status(400).json({
            success: false,
            message: "Work Order Date must be a valid date (YYYY-MM-DD, year 1900–2100).",
          });
        }
        resolvedWorkOrderDate = parsedWoDate;
      }
    }

    // 8. Validate services & customServices (BUG-06 & BUG-09)
    const isPackageInvoice = Boolean(sourceInvoice.isPackageInvoice);
    let copiedServiceIds = Array.isArray(sourceInvoice.services)
      ? sourceInvoice.services.map((s) => (typeof s === "object" && s?._id ? s._id : s))
      : [];

    if (!isPackageInvoice && Object.hasOwn(body, "services")) {
      if (!Array.isArray(body.services)) {
        return res.status(400).json({
          success: false,
          message: "Services must be an array of service IDs.",
        });
      }
      const allowedSourceIds = new Set(copiedServiceIds.map(String));
      const seenIds = new Set();
      const dedupedIds = [];
      for (let i = 0; i < body.services.length; i++) {
        const rawEntry = body.services[i];
        const rawId =
          rawEntry && typeof rawEntry === "object" && !(rawEntry instanceof mongoose.Types.ObjectId)
            ? rawEntry._id
            : rawEntry;
        if (
          rawId === undefined ||
          rawId === null ||
          (typeof rawId !== "string" && !(rawId instanceof mongoose.Types.ObjectId)) ||
          !mongoose.isValidObjectId(rawId)
        ) {
          return res.status(400).json({
            success: false,
            message: `Invalid service ID at index ${i}.`,
          });
        }
        const idStr = String(rawId);
        if (!seenIds.has(idStr)) {
          seenIds.add(idStr);
          dedupedIds.push(rawId);
        }
      }

      // Verify any non-source service ID belongs to the same customer
      const extraIds = dedupedIds.filter((s) => !allowedSourceIds.has(String(s)));
      if (extraIds.length > 0) {
        const verifiedExtras = await Service.find({
          _id: { $in: extraIds },
          customer: sourceInvoice.customer,
        }).select("_id");
        if (verifiedExtras.length !== extraIds.length) {
          return res.status(400).json({
            success: false,
            message: "One or more selected services do not belong to this customer.",
          });
        }
      }
      copiedServiceIds = dedupedIds;
    }

    let copiedCustomServices = Array.isArray(sourceInvoice.customServices)
      ? sourceInvoice.customServices.map((cs) => ({
          serviceName: cs.serviceName,
          amount: roundCurrency(cs.amount || 0),
          desc: cs.desc || "",
          serviceDate: cs.serviceDate || parsedInvoiceDate,
        }))
      : [];

    if (!isPackageInvoice && Object.hasOwn(body, "customServices")) {
      if (!Array.isArray(body.customServices)) {
        return res.status(400).json({
          success: false,
          message: "Custom services must be an array.",
        });
      }
      const validatedCustom = [];
      for (let i = 0; i < body.customServices.length; i++) {
        const cs = body.customServices[i];
        if (!cs || typeof cs !== "object" || Array.isArray(cs)) {
          return res.status(400).json({
            success: false,
            message: `Custom service #${i + 1} must be an object.`,
          });
        }
        const nameRes = parseStrictOptionalString(cs.serviceName, `Custom service #${i + 1} name`, {
          maxLength: 500,
        });
        if (!nameRes.valid || !nameRes.value) {
          return res.status(400).json({
            success: false,
            message: nameRes.valid
              ? `Custom service #${i + 1} name is required.`
              : nameRes.message,
          });
        }
        const descRes = parseStrictOptionalString(cs.desc, `Custom service #${i + 1} description`, {
          maxLength: 2000,
        });
        if (!descRes.valid) {
          return res.status(400).json({
            success: false,
            message: descRes.message,
          });
        }
        const amtRes = parseStrictCurrencyAmount(cs.amount, `Custom service #${i + 1} amount`, {
          allowZero: true,
        });
        if (!amtRes.valid) {
          return res.status(400).json({
            success: false,
            message: amtRes.message,
          });
        }
        let csDate = parsedInvoiceDate;
        if (
          cs.serviceDate !== undefined &&
          cs.serviceDate !== null &&
          !(typeof cs.serviceDate === "string" && cs.serviceDate.trim() === "")
        ) {
          const parsedCsDate = parseStrictDateOnly(cs.serviceDate);
          if (!parsedCsDate) {
            return res.status(400).json({
              success: false,
              message: `Custom service #${i + 1} date must be a valid date (YYYY-MM-DD, year 1900–2100).`,
            });
          }
          csDate = parsedCsDate;
        }
        validatedCustom.push({
          serviceName: nameRes.value,
          amount: amtRes.value,
          desc: descRes.value,
          serviceDate: csDate,
        });
      }
      copiedCustomServices = validatedCustom;
    }

    // 9. Preserve historical customerSnapshot from source invoice; fallback to Customer record for legacy invoices (BUG-11)
    const sourceSnap = sourceInvoice.customerSnapshot
      ? typeof sourceInvoice.customerSnapshot.toObject === "function"
        ? sourceInvoice.customerSnapshot.toObject()
        : { ...sourceInvoice.customerSnapshot }
      : null;

    const hasUsableSourceSnap = Boolean(
      sourceSnap &&
        (String(sourceSnap.fullName || "").trim() ||
          String(sourceSnap.companyName || "").trim()),
    );

    let customerSnapshot;
    if (hasUsableSourceSnap) {
      customerSnapshot = {
        jobNo: sourceSnap.jobNo || "",
        fullName: sourceSnap.fullName || "",
        companyName: sourceSnap.companyName || "",
        address: sourceSnap.address || "",
        phone: sourceSnap.phone || "",
        email: sourceSnap.email || "",
        gstNumber: sourceSnap.gstNumber || "",
        contactPerson: sourceSnap.contactPerson || "",
        snapshotTakenAt: sourceSnap.snapshotTakenAt || new Date(),
      };
    } else {
      let fallbackCustomer = null;
      if (sourceInvoice.customer && mongoose.isValidObjectId(sourceInvoice.customer)) {
        try {
          const custQuery = Customer.findById(sourceInvoice.customer);
          fallbackCustomer =
            custQuery && typeof custQuery.lean === "function"
              ? await custQuery.lean()
              : await custQuery;
        } catch {
          fallbackCustomer = null;
        }
      }
      customerSnapshot = {
        jobNo: fallbackCustomer?.jobNo || fallbackCustomer?.archivedJobNo || sourceSnap?.jobNo || "",
        fullName: fallbackCustomer?.fullName || fallbackCustomer?.companyName || "",
        companyName: fallbackCustomer?.companyName || "",
        address: fallbackCustomer?.address || sourceSnap?.address || sourceInvoice.premisesTreated || "",
        phone: fallbackCustomer?.phone || sourceSnap?.phone || "",
        email: fallbackCustomer?.email || sourceSnap?.email || "",
        gstNumber: fallbackCustomer?.gstNumber || sourceSnap?.gstNumber || sourceInvoice.gstNumber || "",
        contactPerson: fallbackCustomer?.contactPerson || sourceSnap?.contactPerson || "",
        snapshotTakenAt: new Date(),
      };
    }

    // 10. Preserve package snapshot verbatim if source is a package invoice
    const copiedPackageSnapshot = isPackageInvoice && sourceInvoice.packageSnapshot
      ? {
          packageReference: sourceInvoice.packageSnapshot.packageReference || "",
          packageName: sourceInvoice.packageSnapshot.packageName || "",
          description: sourceInvoice.packageSnapshot.description || "",
          totalAmount: sourceInvoice.packageSnapshot.totalAmount ?? null,
          services: Array.isArray(sourceInvoice.packageSnapshot.services)
            ? sourceInvoice.packageSnapshot.services.map((ps) => ({
                serviceId: ps.serviceId || undefined,
                serviceName: ps.serviceName || "",
                frequency: ps.frequency || "",
                desc: ps.desc || "",
                address: ps.address || "",
                serviceDate: ps.serviceDate || null,
                jobNo: ps.jobNo || "",
              }))
            : [],
        }
      : undefined;

    // 11. Resolve billing/metadata fields (all already strictly validated as strings above)
    const isGstInvoice = effectiveInvoiceType === "GST";
    const billingPeriodVal = Object.hasOwn(validatedText, "billingPeriod")
      ? validatedText.billingPeriod
        ? normalizeBillingPeriod(validatedText.billingPeriod, parsedInvoiceDate)
        : ""
      : sourceInvoice.billingPeriod || normalizeBillingPeriod("", parsedInvoiceDate);

    const effectiveGstNumber = isGstInvoice
      ? Object.hasOwn(validatedText, "gstNumber")
        ? validatedText.gstNumber
        : sourceInvoice.gstNumber || ""
      : "";
    const effectiveHsnCode = isGstInvoice
      ? Object.hasOwn(validatedText, "hsnCode")
        ? validatedText.hsnCode
        : sourceInvoice.hsnCode || ""
      : "";
    const effectiveSacCode = isGstInvoice
      ? Object.hasOwn(validatedText, "sacCode")
        ? validatedText.sacCode
        : sourceInvoice.sacCode || ""
      : "";

    const finalAmountInWords =
      validatedText.amountInWords || `Rupees ${numberToWords(totalAmount)} Only`;

    const actorId = req.admin?._id || req.user?._id || undefined;

    // 12. ALL validation & business checks passed -> now allocate fresh unique invoice number (BUG-14)
    let newInvoice;
    const maxRetries = 3;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const { documentNumber: invoiceNumber } = await generateDocumentNumber(
        "INVOICE",
        { invoiceType: effectiveInvoiceType },
      );

      try {
        newInvoice = await Invoice.create({
          invoiceNumber,
          invoiceDate: parsedInvoiceDate,
          dueDate: parsedDueDate,
          invoiceType: effectiveInvoiceType,
          billingPeriod: billingPeriodVal,
          contractPeriod: Object.hasOwn(validatedText, "contractPeriod")
            ? validatedText.contractPeriod
            : sourceInvoice.contractPeriod || "",
          customer: sourceInvoice.customer,
          customerSnapshot,
          services: copiedServiceIds,
          customServices: copiedCustomServices,
          workOrderNumber: Object.hasOwn(validatedText, "workOrderNumber")
            ? validatedText.workOrderNumber
            : sourceInvoice.workOrderNumber || "",
          workOrderDate: resolvedWorkOrderDate,
          gstNumber: effectiveGstNumber,
          particulars: Object.hasOwn(validatedText, "particulars")
            ? validatedText.particulars
            : sourceInvoice.particulars,
          premisesTreated: Object.hasOwn(validatedText, "premisesTreated")
            ? validatedText.premisesTreated
            : sourceInvoice.premisesTreated || "",
          treatmentType: Object.hasOwn(validatedText, "treatmentType")
            ? validatedText.treatmentType
            : sourceInvoice.treatmentType || "",
          hsnCode: effectiveHsnCode,
          sacCode: effectiveSacCode,
          tax: calculatedTax,
          subtotal: effectiveSubtotal,
          totalTax,
          totalAmount,
          amountInWords: finalAmountInWords,
          notes: Object.hasOwn(validatedText, "notes")
            ? validatedText.notes
            : sourceInvoice.notes || "",
          status: "Generated",
          isDeleted: false,

          // CRITICAL FINANCIAL SAFEGUARDS — Payment Isolation (always unpaid)
          paymentStatus: "Pending",
          amountPaid: 0,
          balanceAmount: totalAmount,
          paymentHistory: [],
          revisionHistory: [],
          tds: 0,
          rtn: 0,

          // Package preservation
          packageId: isPackageInvoice ? sourceInvoice.packageId || null : null,
          isPackageInvoice,
          ...(copiedPackageSnapshot ? { packageSnapshot: copiedPackageSnapshot } : {}),

          // Lineage metadata
          generatedFromInvoice: sourceInvoice._id,
          generationType: "MANUAL_COPY",
          ...(clientRequestId ? { generationRequestId: clientRequestId } : {}),
          ...(actorId ? { generatedBy: actorId } : {}),
        });
        break;
      } catch (createErr) {
        // Multi-instance DB idempotency E11000 handling on generationRequestId (BUG-03)
        const isDuplicateRequestId =
          createErr.code === 11000 &&
          clientRequestId &&
          (createErr.keyPattern?.generationRequestId ||
            (createErr.message && createErr.message.includes("generationRequestId")));

        if (isDuplicateRequestId) {
          const existing = await populateInvoiceQuery(
            Invoice.findOne({
              generationRequestId: clientRequestId,
              isDeleted: false,
            }),
          );
          if (existing) {
            return res.status(200).json({
              success: true,
              duplicate: true,
              message: "Invoice was already generated for this request.",
              invoice: existing,
            });
          }
        }

        const isDuplicateInvoiceNumber =
          createErr.code === 11000 &&
          (createErr.keyPattern?.invoiceNumber ||
            (createErr.message && createErr.message.includes("invoiceNumber")));

        if (isDuplicateInvoiceNumber && attempt < maxRetries) {
          console.warn(
            `Invoice number collision on "${invoiceNumber}", retrying attempt ${attempt + 1}/${maxRetries}...`,
          );
          continue;
        }
        throw createErr;
      }
    }

    const populatedInvoice = await newInvoice.populate([
      { path: "customer" },
      { path: "services" },
      { path: "generatedBy", select: "-password -refreshToken" },
      { path: "generatedFromInvoice", select: "invoiceNumber invoiceDate totalAmount isDeleted" },
    ]);

    logAuditEvent({
      req,
      action: "INVOICE_GENERATED_FROM_EXISTING",
      module: "Invoices",
      targetId: String(populatedInvoice._id),
      details: {
        newInvoiceId: String(populatedInvoice._id),
        newInvoiceNumber: populatedInvoice.invoiceNumber,
        sourceInvoiceId: String(sourceInvoice._id),
        sourceInvoiceNumber: sourceInvoice.invoiceNumber,
        invoiceType: effectiveInvoiceType,
        subtotal: effectiveSubtotal,
        totalTax,
        totalAmount,
        isPackageInvoice,
      },
      status: "SUCCESS",
    });

    return res.status(201).json({
      success: true,
      message: `Invoice ${populatedInvoice.invoiceNumber} generated successfully.`,
      invoice: populatedInvoice,
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  } finally {
    if (acquiredLock && lockKey) {
      inFlightGenerationKeys.delete(lockKey);
    }
  }
};

// ==========================
// GET ALL INVOICES
// ==========================

export const getInvoices = async (req, res) => {
  try {
    const filter = {
      isDeleted: false,
    };

    const { invoiceType } = req?.query || {};
    if (invoiceType && ["GST", "NON_GST"].includes(invoiceType)) {
      filter.invoiceType = invoiceType;
    }

    const sortSpec = getCreatedAtSortSpec(req?.query?.sortOrder);
    const invoices = await Invoice.find(filter)
      .populate("customer")
      .populate("services")
      .populate("generatedBy", "-password -refreshToken")
      .sort(sortSpec);

    res.status(200).json({
      success: true,
      count: invoices.length,
      invoices,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// ==========================
// GET SINGLE INVOICE
// ==========================

export const getInvoiceById = async (req, res) => {
  try {
    const invoice = await populateInvoiceQuery(
      Invoice.findOne({
        _id: req.params.id,
        isDeleted: false,
      }),
    );

    if (!invoice) {
      return res.status(404).json({
        success: false,
        message: "Invoice not found",
      });
    }

    const { generatedFrom, generatedInvoices } = await buildGenerationHistory(
      invoice,
    );

    res.status(200).json({
      success: true,
      invoice,
      generatedFrom,
      generatedInvoices,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// ==========================
// UPDATE INVOICE
// ==========================

export const updateInvoice = async (req, res) => {
  try {
    const existingInvoice = await Invoice.findOne({
      _id: req.params.id,
      ...ACTIVE_INVOICE_FILTER,
    });

    if (!existingInvoice) {
      return res.status(404).json({
        success: false,
        message: "Invoice not found",
      });
    }

    const updateData = { ...req.body };

    // Protect immutable relational, audit, and system fields from accidental overwrites
    const protectedFields = [
      "_id",
      "customer",
      "customerSnapshot",
      "services",
      "customServices",
      "packageId",
      "isPackageInvoice",
      "packageSnapshot",
      "generatedBy",
      "generatedFromInvoice",
      "generationType",
      "generationRequestId",
      "importMeta",
      "paymentHistory",
      "revisionHistory",
      "isDeleted",
      "createdAt",
      "updatedAt",
      "revisionReason",
    ];
    for (const field of protectedFields) {
      delete updateData[field];
    }

    // Validate invoice number uniqueness only if explicitly changed
    if (updateData.invoiceNumber !== undefined) {
      const trimmedNumber = String(updateData.invoiceNumber).trim();
      if (!trimmedNumber) {
        return res.status(400).json({
          success: false,
          message: "Invoice number cannot be empty.",
        });
      }

      if (trimmedNumber !== existingInvoice.invoiceNumber) {
        updateData.invoiceNumber = trimmedNumber;
        const duplicateInvoice = await findActiveInvoiceByNormalizedNumber(
          Invoice,
          trimmedNumber,
          req.params.id,
        );
        if (duplicateInvoice) {
          return res.status(400).json({
            success: false,
            message:
              "This invoice number already exists. Please enter a different invoice number.",
          });
        }
      } else {
        delete updateData.invoiceNumber;
      }
    }

    if (updateData.invoiceType !== undefined) {
      if (!["GST", "NON_GST"].includes(updateData.invoiceType)) {
        return res.status(400).json({
          success: false,
          message: "Invoice type must be GST or NON_GST",
        });
      }
    }

    if (updateData.invoiceDate !== undefined) {
      const normalizedInvDate = normalizeDate(updateData.invoiceDate);
      if (normalizedInvDate) updateData.invoiceDate = normalizedInvDate;
    }
    if (updateData.billingPeriod !== undefined) {
      updateData.billingPeriod = normalizeBillingPeriod(
        updateData.billingPeriod,
        updateData.invoiceDate || existingInvoice.invoiceDate,
      );
    }

    // Optional enum fields must be omitted when the form has no selection.
    // Mongoose validates an empty string as an enum value, which causes edits
    // to fail for invoices that do not yet have a payment method.
    if (!updateData.paymentMethod) {
      delete updateData.paymentMethod;
    }

    const hasSubtotalUpdate = Object.hasOwn(req.body, "subtotal");
    if (hasSubtotalUpdate) {
      const rawSubtotal = req.body.subtotal;
      if (
        rawSubtotal === null ||
        rawSubtotal === "" ||
        typeof rawSubtotal === "boolean"
      ) {
        return res.status(400).json({
          success: false,
          message: "Invoice amount (subtotal) must be a valid non-negative number.",
        });
      }
      const parsedSubtotal = Number(rawSubtotal);
      if (!Number.isFinite(parsedSubtotal) || parsedSubtotal < 0) {
        return res.status(400).json({
          success: false,
          message: "Invoice amount (subtotal) must be a valid non-negative number.",
        });
      }
      updateData.subtotal = roundCurrency(parsedSubtotal);
    }

    const taxRateFields = ["cgstPercentage", "sgstPercentage", "igstPercentage"];
    for (const rateField of taxRateFields) {
      if (Object.hasOwn(req.body, rateField)) {
        const rawRate = req.body[rateField];
        if (rawRate === null || rawRate === "" || typeof rawRate === "boolean") {
          return res.status(400).json({
            success: false,
            message: `${rateField} must be a valid non-negative percentage.`,
          });
        }
        const parsedRate = Number(rawRate);
        if (!Number.isFinite(parsedRate) || parsedRate < 0 || parsedRate > 100) {
          return res.status(400).json({
            success: false,
            message: `${rateField} must be between 0 and 100.`,
          });
        }
      }
    }

    const hasAmountPaidUpdate = Object.hasOwn(req.body, "amountPaid");
    if (hasAmountPaidUpdate) {
      const rawPaid = req.body.amountPaid;
      if (rawPaid === null || rawPaid === "" || typeof rawPaid === "boolean") {
        return res.status(400).json({
          success: false,
          message: "Amount paid must be a valid non-negative number.",
        });
      }
      const parsedPaid = Number(rawPaid);
      if (!Number.isFinite(parsedPaid) || parsedPaid < 0) {
        return res.status(400).json({
          success: false,
          message: "Amount paid must be a valid non-negative number.",
        });
      }
      updateData.amountPaid = roundCurrency(parsedPaid);
    }

    const effectiveStatus = updateData.status ?? existingInvoice.status;
    const effectiveInvoiceType = updateData.invoiceType ?? existingInvoice.invoiceType;
    const effectiveSubtotal = hasSubtotalUpdate
      ? updateData.subtotal
      : roundCurrency(existingInvoice.subtotal ?? existingInvoice.totalAmount ?? 0);
    const hasUpdatedTaxRates = taxRateFields.some((field) =>
      Object.hasOwn(req.body, field),
    );
    const isNonGstInvoice = effectiveInvoiceType === "NON_GST";

    if (
      existingInvoice.status === "Cancelled" &&
      effectiveStatus === "Cancelled" &&
      (hasSubtotalUpdate || hasUpdatedTaxRates || Object.hasOwn(req.body, "invoiceType"))
    ) {
      return res.status(400).json({
        success: false,
        message: "Cannot modify amounts or tax on a cancelled invoice.",
      });
    }

    const shouldRecalculateTotals =
      hasSubtotalUpdate ||
      hasUpdatedTaxRates ||
      Object.hasOwn(req.body, "invoiceType") ||
      hasAmountPaidUpdate ||
      Object.hasOwn(req.body, "totalAmount");

    let calculatedTotalTax = roundCurrency(existingInvoice.totalTax ?? 0);
    let calculatedTotalAmount = roundCurrency(existingInvoice.totalAmount ?? 0);

    if (shouldRecalculateTotals) {
      if (isNonGstInvoice) {
        updateData.gstNumber = "";
        updateData.hsnCode = "";
        updateData.sacCode = "";
        updateData.tax = {
          cgstPercentage: 0,
          cgstAmount: 0,
          sgstPercentage: 0,
          sgstAmount: 0,
          igstPercentage: 0,
          igstAmount: 0,
        };
        calculatedTotalTax = 0;
        calculatedTotalAmount = roundCurrency(effectiveSubtotal);
      } else {
        const cgstPct = Object.hasOwn(req.body, "cgstPercentage")
          ? Number(req.body.cgstPercentage)
          : resolveInvoiceTaxRate(existingInvoice, "cgstPercentage", "cgstAmount");
        const sgstPct = Object.hasOwn(req.body, "sgstPercentage")
          ? Number(req.body.sgstPercentage)
          : resolveInvoiceTaxRate(existingInvoice, "sgstPercentage", "sgstAmount");
        const igstPct = Object.hasOwn(req.body, "igstPercentage")
          ? Number(req.body.igstPercentage)
          : resolveInvoiceTaxRate(existingInvoice, "igstPercentage", "igstAmount");

        const taxResult = calculateInvoiceTaxTotals({
          subtotal: effectiveSubtotal,
          invoiceType: "GST",
          cgstPercentage: cgstPct,
          sgstPercentage: sgstPct,
          igstPercentage: igstPct,
        });

        updateData.tax = taxResult.tax;
        calculatedTotalTax = taxResult.totalTax;
        calculatedTotalAmount = taxResult.totalAmount;
      }

      updateData.subtotal = effectiveSubtotal;
      updateData.totalTax = calculatedTotalTax;
      updateData.totalAmount = calculatedTotalAmount;

      const effectiveAmountPaid = hasAmountPaidUpdate
        ? updateData.amountPaid
        : roundCurrency(existingInvoice.amountPaid ?? 0);

      const recordedHistorySum = roundCurrency(
        (existingInvoice.paymentHistory || []).reduce(
          (sum, entry) => sum + Number(entry?.receivedAmount || 0),
          0,
        ),
      );
      if (recordedHistorySum > 0 && effectiveAmountPaid + 0.001 < recordedHistorySum) {
        return res.status(400).json({
          success: false,
          message: `Amount paid (₹${effectiveAmountPaid.toLocaleString("en-IN")}) cannot be less than recorded payment history total (₹${recordedHistorySum.toLocaleString("en-IN")}).`,
        });
      }

      if (calculatedTotalAmount + 0.001 < effectiveAmountPaid) {
        return res.status(400).json({
          success: false,
          message: `New invoice total (₹${calculatedTotalAmount.toLocaleString("en-IN")}) cannot be less than the amount already collected (₹${effectiveAmountPaid.toLocaleString("en-IN")}). Please record a refund or credit adjustment before reducing the invoice amount below collected payments.`,
        });
      }

      const newBalanceAmount = roundCurrency(
        Math.max(0, calculatedTotalAmount - effectiveAmountPaid),
      );
      updateData.balanceAmount = newBalanceAmount;

      const requestedPaymentStatus =
        updateData.paymentStatus ?? existingInvoice.paymentStatus;
      if (requestedPaymentStatus !== "Cancelled") {
        if (
          newBalanceAmount === 0 &&
          calculatedTotalAmount > 0 &&
          effectiveAmountPaid >= calculatedTotalAmount
        ) {
          updateData.paymentStatus = "Paid";
        } else if (requestedPaymentStatus === "Paid" && newBalanceAmount > 0) {
          updateData.paymentStatus =
            effectiveAmountPaid > 0 ? "Partially Paid" : "Pending";
        } else if (
          (hasSubtotalUpdate ||
            hasUpdatedTaxRates ||
            Object.hasOwn(req.body, "invoiceType") ||
            hasAmountPaidUpdate) &&
          requestedPaymentStatus !== "Overdue"
        ) {
          updateData.paymentStatus =
            effectiveAmountPaid > 0 ? "Partially Paid" : "Pending";
        }
      }

      // Keep amountInWords consistent when totalAmount changes unless explicitly customized
      const prevTotal = roundCurrency(existingInvoice.totalAmount ?? 0);
      const prevAutoWords = `Rupees ${numberToWords(prevTotal)} Only`;
      const nextAutoWords = `Rupees ${numberToWords(calculatedTotalAmount)} Only`;
      const incomingWords =
        updateData.amountInWords !== undefined
          ? String(updateData.amountInWords).trim()
          : undefined;
      const existingWords = String(existingInvoice.amountInWords || "").trim();

      if (calculatedTotalAmount !== prevTotal) {
        const isUnmodifiedWords =
          incomingWords === undefined ||
          incomingWords === "" ||
          incomingWords.toLowerCase() === existingWords.toLowerCase() ||
          incomingWords.toLowerCase() === prevAutoWords.toLowerCase();
        if (isUnmodifiedWords) {
          updateData.amountInWords = nextAutoWords;
        }
      } else if (incomingWords === "") {
        updateData.amountInWords = nextAutoWords;
      }
    }

    delete updateData.cgstPercentage;
    delete updateData.sgstPercentage;
    delete updateData.igstPercentage;

    const amountOrTaxChanged =
      roundCurrency(existingInvoice.subtotal ?? 0) !== effectiveSubtotal ||
      roundCurrency(existingInvoice.totalTax ?? 0) !== calculatedTotalTax ||
      roundCurrency(existingInvoice.totalAmount ?? 0) !== calculatedTotalAmount ||
      existingInvoice.invoiceType !== effectiveInvoiceType;

    const updateQuery = { $set: updateData };
    if (amountOrTaxChanged) {
      updateQuery.$push = {
        revisionHistory: {
          revisedAt: new Date(),
          revisedBy: req.admin?._id || req.user?._id || null,
          reason: String(
            req.body.revisionReason || "Invoice amount or tax updated",
          ).trim(),
          previousSubtotal: existingInvoice.subtotal,
          newSubtotal: effectiveSubtotal,
          previousTotalTax: existingInvoice.totalTax,
          newTotalTax: calculatedTotalTax,
          previousTotalAmount: existingInvoice.totalAmount,
          newTotalAmount: calculatedTotalAmount,
          previousInvoiceType: existingInvoice.invoiceType,
          newInvoiceType: effectiveInvoiceType,
        },
      };
    }

    const invoice = await Invoice.findOneAndUpdate(
      { _id: req.params.id, ...ACTIVE_INVOICE_FILTER },
      updateQuery,
      {
        returnDocument: "after",
        runValidators: true,
      },
    )
      .populate("customer")
      .populate("services");

    if (!invoice) {
      return res.status(404).json({
        success: false,
        message: "Invoice not found",
      });
    }

    logAuditEvent({
      req,
      action: amountOrTaxChanged ? "INVOICE_AMOUNT_AMENDED" : "INVOICE_UPDATED",
      module: "Invoices",
      targetId: String(invoice._id),
      details: {
        invoiceNumber: invoice.invoiceNumber,
        isPackageInvoice: Boolean(invoice.isPackageInvoice),
        previousSubtotal: existingInvoice.subtotal,
        newSubtotal: invoice.subtotal,
        previousTotalTax: existingInvoice.totalTax,
        newTotalTax: invoice.totalTax,
        previousTotalAmount: existingInvoice.totalAmount,
        newTotalAmount: invoice.totalAmount,
        previousBalanceAmount: existingInvoice.balanceAmount,
        newBalanceAmount: invoice.balanceAmount,
      },
      status: "SUCCESS",
    });

    res.status(200).json({
      success: true,
      invoice,
    });
  } catch (error) {
    if (
      error.code === 11000 &&
      (error.keyPattern?.invoiceNumber ||
        (error.message && error.message.includes("invoiceNumber")))
    ) {
      return res.status(400).json({
        success: false,
        message:
          "This invoice number already exists. Please enter a different invoice number.",
      });
    }
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// ==========================
// UPDATE PAYMENT STATUS
// ==========================

export const updatePaymentStatus = async (req, res) => {
  try {
    const { paymentStatus, paymentMethod, amountPaid, transactionReference } =
      req.body;

    const invoice = await Invoice.findOne({
      _id: req.params.id,
      ...ACTIVE_INVOICE_FILTER,
    });

    if (!invoice) {
      return res.status(404).json({
        success: false,
        message: "Invoice not found",
      });
    }

    invoice.paymentStatus = paymentStatus;

    invoice.paymentMethod = paymentMethod;

    invoice.amountPaid = amountPaid;

    invoice.transactionReference = transactionReference;

    invoice.balanceAmount = invoice.totalAmount - amountPaid;

    if (paymentStatus === "Paid") {
      invoice.paymentDate = new Date();
    }

    await invoice.save();

    res.status(200).json({
      success: true,
      invoice,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// ==========================
// DELETE INVOICE
// ==========================

export const deleteInvoice = async (req, res) => {
  try {
    const invoice = await Invoice.findOne({
      _id: req.params.id,
      ...ACTIVE_INVOICE_FILTER,
    });

    if (!invoice) {
      return res.status(404).json({
        success: false,
        message: "Invoice not found",
      });
    }

    invoice.isDeleted = true;

    await invoice.save();

    res.status(200).json({
      success: true,
      message: "Invoice deleted successfully",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Bulk Soft-Delete Invoices (preserves accounting & sequence history)
export const bulkDeleteInvoices = async (req, res) => {
  return executeBulkDelete({
    req,
    res,
    Model: Invoice,
    moduleName: "Invoices",
    entityLabel: "Invoice",
    extraQuery: { isDeleted: false },
    performDelete: async (invoice, session) => {
      invoice.isDeleted = true;
      await invoice.save(session ? { session } : {});
    },
  });
};

// ==========================
// GENERATE INVOICE DOCX
// ==========================

export const generateInvoiceDocxFile = async (req, res) => {
  try {
    const invoice = await Invoice.findOne({
      _id: req.params.id,
      isDeleted: false,
    })
      .populate("customer")
      .populate("services");

    if (!invoice) {
      return res.status(404).json({
        success: false,
        message: "Invoice not found",
      });
    }

    const result = await generateInvoiceDocx(invoice);

    if (result.isPdfDirect) {
      const fileName = `${invoice.invoiceNumber}.pdf`;
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
      res.setHeader("Content-Length", result.buffer.length);
      return res.send(result.buffer);
    }

    const fileName = `${invoice.invoiceNumber}.docx`;

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );

    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);

    return res.send(result.buffer);
  } catch (error) {
    console.error("Generate invoice DOCX error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

export const generateInvoicePdf = async (req, res) => {
  try {
    const invoice = await Invoice.findOne({
      _id: req.params.id,
      isDeleted: false,
    })
      .populate("customer")
      .populate("services");

    if (!invoice) {
      return res.status(404).json({
        success: false,
        message: "Invoice not found",
      });
    }

    const docxResult = await generateInvoiceDocx(invoice);
    const pdfBuffer = docxResult.isPdfDirect
      ? docxResult.buffer
      : await convertDocxToPdf(docxResult.buffer);

    const fileName = `${invoice.invoiceNumber}.pdf`;

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${fileName}"`);
    res.setHeader("Content-Length", pdfBuffer.length);

    return res.send(pdfBuffer);
  } catch (error) {
    console.error("Generate invoice PDF error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

// ==========================
// GET INVOICE BY SERVICE ID
// ==========================

export const getInvoiceByServiceId = async (req, res) => {
  try {
    const { serviceId } = req.params;

    if (!mongoose.isValidObjectId(serviceId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Service ID",
      });
    }

    const invoice = await Invoice.findOne({
      services: serviceId,
      isDeleted: false,
    })
      .populate("customer")
      .populate("services")
      .populate("generatedBy", "-password -refreshToken");

    if (!invoice) {
      return res.status(200).json({
        success: true,
        exists: false,
        invoice: null,
      });
    }

    return res.status(200).json({
      success: true,
      exists: true,
      invoice,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

