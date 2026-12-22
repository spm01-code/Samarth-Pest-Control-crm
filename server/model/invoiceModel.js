import mongoose from "mongoose";
import { INVOICE_PARTIAL_INDEX_NAME } from "../utils/invoiceNumberHelper.js";

const invoiceSchema = new mongoose.Schema(
  {
    // =====================
    // Invoice Details
    // =====================

    invoiceNumber: {
      type: String,
      required: true,
      trim: true,
    },

    invoiceDate: {
      type: Date,
      default: Date.now,
    },

    invoiceType: {
      type: String,
      enum: ["GST", "NON_GST"],
      default: "GST",
      required: true,
    },

    dueDate: {
      type: Date,
    },

    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      required: true,
    },

    customerSnapshot: {
      jobNo: { type: String, trim: true },
      fullName: { type: String, trim: true },
      companyName: { type: String, trim: true },
      address: { type: String, trim: true },
      phone: { type: String, trim: true },
      email: { type: String, trim: true },
      gstNumber: { type: String, trim: true },
      contactPerson: { type: String, trim: true },
      snapshotTakenAt: { type: Date, default: Date.now },
    },

    billingPeriod: {
      type: String,
      trim: true,
    },

    contractPeriod: {
      type: String,
      trim: true,
    },

    // Work Order Details
    workOrderNumber: {
      type: String,
      trim: true,
    },

    workOrderDate: {
      type: Date,
    },

    // GST Details
    gstNumber: {
      type: String,
      trim: true,
    },

    // Invoice Content
    particulars: {
      type: String,
      default:
        "Being Charges for pest management service rendered as details mentioned below.",
    },

    premisesTreated: {
      type: String,
      trim: true,
    },

    treatmentType: {
      type: String,
      trim: true,
    },

    hsnCode: {
      type: String,
      trim: true,
    },

    sacCode: {
      type: String,
      trim: true,
    },

    // =====================
    // Service Details
    // =====================

    services: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Service",
      },
    ],

    customServices: [
      {
        serviceName: {
          type: String,
          required: true,
          trim: true,
        },
        amount: {
          type: Number,
          required: true,
          min: 0,
        },
        desc: {
          type: String,
          trim: true,
        },
        serviceDate: {
          type: Date,
          default: Date.now,
        },
      },
    ],

    // =====================
    // Tax Details
    // =====================

    tax: {
      cgstPercentage: {
        type: Number,
        default: 0,
      },

      cgstAmount: {
        type: Number,
        default: 0,
      },

      sgstPercentage: {
        type: Number,
        default: 0,
      },

      sgstAmount: {
        type: Number,
        default: 0,
      },

      igstPercentage: {
        type: Number,
        default: 0,
      },

      igstAmount: {
        type: Number,
        default: 0,
      },
    },

    // =====================
    // Invoice Amounts
    // =====================

    subtotal: {
      type: Number,
      required: true,
      min: 0,
    },

    totalTax: {
      type: Number,
      required: true,
      default: 0,
    },

    totalAmount: {
      type: Number,
      required: true,
      min: 0,
    },

    amountInWords: {
      type: String,
      trim: true,
      default: "",
    },

    // =====================
    // Payment Details
    // =====================

    paymentStatus: {
      type: String,
      enum: ["Pending", "Partially Paid", "Paid", "Overdue", "Cancelled"],
      default: "Pending",
    },

    paymentMethod: {
      type: String,
      enum: ["Cash", "UPI", "Bank Transfer", "Cheque", "Card"],
    },

    amountPaid: {
      type: Number,
      default: 0,
    },

    balanceAmount: {
      type: Number,
      default: 0,
    },

    paymentDate: {
      type: Date,
    },

    transactionReference: {
      type: String,
      trim: true,
    },

    // =====================
    // Additional Information
    // =====================

    notes: {
      type: String,
      trim: true,
    },

    // =====================
    // PDF Information
    // =====================

    pdfFileName: {
      type: String,
      trim: true,
    },

    pdfPath: {
      type: String,
      trim: true,
    },

    // =====================
    // Invoice Status
    // =====================

    status: {
      type: String,
      enum: ["Draft", "Generated", "Sent", "Cancelled"],
      default: "Generated",
    },

    isDeleted: {
      type: Boolean,
      default: false,
    },

    // Additional Tax / Deductions
    tds: {
      type: Number,
      default: 0,
    },

    rtn: {
      type: Number,
      default: 0,
    },

    // =====================
    // Payment History (populated by importer from Excel payment columns)
    // =====================

    paymentHistory: [
      {
        receivedAmount: { type: Number, default: 0 },
        date: { type: Date },
        mode: { type: String, trim: true },
        balance: { type: Number, default: 0 },
        remark: { type: String, trim: true },
      },
    ],

    gstFile: {
      type: String,
      trim: true,
    },

    // =====================
    // Package Linkage & Immutable Snapshot
    // =====================

    packageId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Package",
      default: null,
      index: true,
    },

    isPackageInvoice: {
      type: Boolean,
      default: false,
    },

    packageSnapshot: {
      packageReference: { type: String, trim: true, default: "" },
      packageName: { type: String, trim: true, default: "" },
      description: { type: String, trim: true, default: "" },
      totalAmount: { type: Number, default: null },
      services: [
        {
          serviceId: { type: mongoose.Schema.Types.ObjectId, ref: "Service" },
          serviceName: { type: String, trim: true, default: "" },
          frequency: { type: String, trim: true, default: "" },
          desc: { type: String, trim: true, default: "" },
          address: { type: String, trim: true, default: "" },
          serviceDate: { type: Date, default: null },
          jobNo: { type: String, trim: true, default: "" },
        },
      ],
    },

    // =====================
    // Audit & Revision Trail
    // =====================

    revisionHistory: [
      {
        revisedAt: { type: Date, default: Date.now },
        revisedBy: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Admin",
          default: null,
        },
        reason: { type: String, trim: true, default: "" },
        previousSubtotal: { type: Number },
        newSubtotal: { type: Number },
        previousTotalTax: { type: Number },
        newTotalTax: { type: Number },
        previousTotalAmount: { type: Number },
        newTotalAmount: { type: Number },
        previousInvoiceType: { type: String, trim: true },
        newInvoiceType: { type: String, trim: true },
      },
    ],

    generatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      required: false,
    },

    // =====================
    // Invoice Generation Lineage (Manual Copy)
    // =====================

    generatedFromInvoice: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Invoice",
      default: null,
      index: true,
    },

    generationType: {
      type: String,
      enum: ["ORIGINAL", "MANUAL_COPY"],
      default: "ORIGINAL",
    },

    generationRequestId: {
      type: String,
      trim: true,
    },

    importMeta: {
      batchId: { type: String, index: true },
      sourceJobNo: { type: String, trim: true },
      sourceRows: [{ type: Number }],
      importedAt: { type: Date },
    },
  },
  {
    timestamps: true,
  },
);

// Enforce uniqueness only across active (non-soft-deleted) invoices so historical
// soft-deleted records remain preserved without blocking re-imports.
invoiceSchema.index(
  { invoiceNumber: 1 },
  {
    name: INVOICE_PARTIAL_INDEX_NAME,
    unique: true,
    partialFilterExpression: { isDeleted: false },
  },
);

// Enforce database-level idempotency across multiple Node.js instances for
// manual invoice generation requests while remaining fully compatible with
// legacy invoices that omit `generationRequestId`.
invoiceSchema.index(
  { generationRequestId: 1 },
  {
    name: "generationRequestId_active_unique",
    unique: true,
    partialFilterExpression: {
      isDeleted: false,
      generationRequestId: { $type: "string", $gt: "" },
    },
  },
);

export default mongoose.model("Invoice", invoiceSchema);
