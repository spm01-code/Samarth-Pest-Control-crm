import mongoose from "mongoose";
import Package from "../model/packageModel.js";
import Customer from "../model/customerModel.js";
import Service from "../model/serviceModel.js";
import Invoice from "../model/invoiceModel.js";
import CompanySetting from "../model/companySettingModel.js";
import {
  createServiceRecord,
  ensureUpcomingDates,
  syncServiceStatuses,
} from "./serviceController.js";
import { generateDocumentNumber } from "../utils/documentNumberService.js";
import { normalizeBillingPeriod } from "../utils/docGenerator.js";
import { numberToWords } from "./invoiceController.js";
import { parsePaymentBasis } from "../utils/paymentBasisHelper.js";
import { getCreatedAtSortSpec } from "../utils/sortHelper.js";

const VALID_PACKAGE_STATUSES = [
  "Draft",
  "Active",
  "Completed",
  "Cancelled",
  "Archived",
];

const buildHttpError = (statusCode, message) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

export const isTxnUnsupportedError = (err) => {
  if (!err) return false;
  const candidates = [err, err.originalError, err.cause].filter(Boolean);
  return candidates.some((e) => {
    if (e.code === 20 || e.codeName === "IllegalOperation") return true;
    const msg = String(e.message || e.errmsg || "");
    return /Transaction numbers are only allowed|replica set|does not support transactions|multi-document transactions|Sessions are not supported|does not support retryable writes/i.test(
      msg,
    );
  });
};

/**
 * Executes a callback inside a MongoDB transaction if the connected cluster supports
 * transactions; automatically falls back to non-transactional execution on deployments
 * without transaction/retryable-write support.
 */
const runWithOptionalTransaction = async (fn) => {
  let session = null;
  let startedTxn = false;

  try {
    session = await mongoose.startSession();
    session.startTransaction();
    startedTxn = true;
  } catch {
    if (session) {
      await session.endSession().catch(() => {});
      session = null;
    }
    startedTxn = false;
  }

  if (!startedTxn || !session) {
    return fn(null);
  }

  try {
    const result = await fn(session);
    await session.commitTransaction();
    return result;
  } catch (err) {
    await session.abortTransaction().catch(() => {});
    if (isTxnUnsupportedError(err)) {
      return fn(null);
    }
    throw err;
  } finally {
    await session.endSession().catch(() => {});
  }
};

const buildCustomerSnapshot = (customer) => ({
  name: customer.fullName || customer.companyName || "",
  phoneNo: customer.phone || "",
  email: customer.email || "",
  address: customer.address || "",
  gstNumber: customer.gstNumber || "",
});

const validateServiceEntries = (services) => {
  if (!Array.isArray(services)) {
    return "Services must be an array";
  }
  for (let i = 0; i < services.length; i++) {
    const item = services[i] || {};
    if (!item.serviceName || !String(item.serviceName).trim()) {
      return `Service #${i + 1}: Service name is required`;
    }
    if (!item.frequency || !String(item.frequency).trim()) {
      return `Service #${i + 1}: Service frequency is required`;
    }
    if (!item.serviceDate) {
      return `Service #${i + 1}: Initial service date is required`;
    }
    const parsedServiceDate = new Date(item.serviceDate);
    if (Number.isNaN(parsedServiceDate.getTime())) {
      return `Service #${i + 1}: Initial service date is invalid`;
    }
    let parsedAmount = null;
    if (
      item.amount !== undefined &&
      item.amount !== null &&
      item.amount !== ""
    ) {
      const parsed = Number(item.amount);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return `Service #${i + 1}: Service amount must be a valid non-negative number`;
      }
      parsedAmount = parsed;
    }
    if (item.paidAmount !== undefined && item.paidAmount !== null && item.paidAmount !== "") {
      const parsedPaid = Number(item.paidAmount);
      if (!Number.isFinite(parsedPaid) || parsedPaid < 0) {
        return `Service #${i + 1}: Paid amount must be a valid non-negative number`;
      }
      if (parsedAmount !== null && parsedPaid > parsedAmount) {
        return `Service #${i + 1}: Paid amount cannot exceed service amount`;
      }
    }
    const basisCheck = parsePaymentBasis(item.paymentBasis);
    if (!basisCheck.valid) {
      return `Service #${i + 1}: ${basisCheck.error}`;
    }
  }
  return null;
};

const buildServicePayloadsForPackage = ({
  items,
  customerDoc,
  packageId,
  packageReference,
  packageName,
  fallbackDate,
}) =>
  items.map((item) => {
    const rawAmount =
      item.amount !== undefined && item.amount !== null && item.amount !== ""
        ? Number(item.amount)
        : null;

    return {
      ...item,
      serviceName: String(item.serviceName).trim(),
      customer: customerDoc._id,
      customerName: customerDoc.fullName || customerDoc.companyName || "",
      address:
        item.address && String(item.address).trim()
          ? String(item.address).trim()
          : customerDoc.address || "",
      contactPerson:
        item.contactPerson && String(item.contactPerson).trim()
          ? String(item.contactPerson).trim()
          : customerDoc.contactPerson || "",
      contactNumber:
        item.contactNumber && String(item.contactNumber).trim()
          ? String(item.contactNumber).trim()
          : customerDoc.phone || "",
      serviceDate: item.serviceDate || fallbackDate,
      amount: rawAmount,
      totalAmount: rawAmount,
      packageId,
      packageMeta: {
        packageReference,
        packageName,
      },
    };
  });

const formatPackageResponse = async (pkgDoc) => {
  const pkgObj = pkgDoc.toObject ? pkgDoc.toObject() : { ...pkgDoc };
  pkgObj.services = Array.isArray(pkgObj.services)
    ? pkgObj.services.map((s) => ensureUpcomingDates(s))
    : [];
  const invoices = await Invoice.find({
    packageId: pkgObj._id,
    isDeleted: false,
  })
    .select(
      "invoiceNumber invoiceType invoiceDate totalAmount subtotal totalTax paymentStatus status packageSnapshot",
    )
    .sort({ createdAt: -1 });
  pkgObj.invoices = invoices;
  return pkgObj;
};

/**
 * POST /api/packages/create
 * Creates a Package and atomically creates all included CRM Service documents
 * using shared createServiceRecord logic.
 */
export const createPackage = async (req, res) => {
  try {
    const {
      packageName,
      customer,
      description = "",
      totalAmount,
      startDate,
      endDate = null,
      status = "Active",
      services = [],
    } = req.body;

    if (!packageName || !String(packageName).trim()) {
      return res.status(400).json({
        success: false,
        message: "Package name is required",
      });
    }

    if (!customer || !mongoose.Types.ObjectId.isValid(customer)) {
      return res.status(400).json({
        success: false,
        message: "A valid customer selection is required",
      });
    }

    const parsedTotalAmount = Number(totalAmount);
    if (
      totalAmount === undefined ||
      totalAmount === null ||
      totalAmount === "" ||
      !Number.isFinite(parsedTotalAmount) ||
      parsedTotalAmount < 0
    ) {
      return res.status(400).json({
        success: false,
        message: "Package total amount must be a valid non-negative number",
      });
    }

    if (!startDate) {
      return res.status(400).json({
        success: false,
        message: "Package start date is required",
      });
    }

    const startParsed = new Date(startDate);
    if (Number.isNaN(startParsed.getTime())) {
      return res.status(400).json({
        success: false,
        message: "Package start date is invalid",
      });
    }

    let endParsed = null;
    if (endDate) {
      endParsed = new Date(endDate);
      if (Number.isNaN(endParsed.getTime())) {
        return res.status(400).json({
          success: false,
          message: "Package end date is invalid",
        });
      }
      if (endParsed < startParsed) {
        return res.status(400).json({
          success: false,
          message: "Package end date cannot be earlier than start date",
        });
      }
    }

    if (!VALID_PACKAGE_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid package status "${status}"`,
      });
    }

    if (status !== "Draft" && (!Array.isArray(services) || services.length === 0)) {
      return res.status(400).json({
        success: false,
        message: "At least one service must be added to create a package",
      });
    }

    const serviceErr = validateServiceEntries(services);
    if (serviceErr) {
      return res.status(400).json({
        success: false,
        message: serviceErr,
      });
    }

    const customerDoc = await Customer.findById(customer);
    if (!customerDoc) {
      return res.status(404).json({
        success: false,
        message: "Selected customer not found",
      });
    }

    const trimmedName = String(packageName).trim();
    const user = req.admin || req.user || null;

    const createdPkg = await runWithOptionalTransaction(async (session) => {
      const packageId = new mongoose.Types.ObjectId();
      const createdServiceIds = [];
      let pkgSaved = false;

      try {
        const maxRetries = 3;
        let packageReference = "";

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
          const { documentNumber } = await generateDocumentNumber(
            "PACKAGE",
            session ? { session } : {},
          );
          packageReference = documentNumber;

          // Build and create each independent CRM Service record linked to this package
          const servicePayloads = buildServicePayloadsForPackage({
            items: services,
            customerDoc,
            packageId,
            packageReference,
            packageName: trimmedName,
            fallbackDate: startParsed,
          });

          if (createdServiceIds.length === 0) {
            for (const sPayload of servicePayloads) {
              const srv = await createServiceRecord(sPayload, {
                customerDoc,
                user,
                session,
              });
              createdServiceIds.push(srv._id);
            }
          } else {
            // Update metadata if retrying package reference uniqueness
            await Service.updateMany(
              { _id: { $in: createdServiceIds } },
              { $set: { "packageMeta.packageReference": packageReference } },
              session ? { session } : {},
            );
          }

          try {
            const pkgDoc = new Package({
              _id: packageId,
              packageReference,
              packageName: trimmedName,
              customer: customerDoc._id,
              customerName: customerDoc.fullName || customerDoc.companyName || "",
              customerPhone: customerDoc.phone || "",
              customerSnapshot: buildCustomerSnapshot(customerDoc),
              description: String(description || "").trim(),
              totalAmount: parsedTotalAmount,
              startDate: startParsed,
              endDate: endParsed,
              status,
              services: createdServiceIds,
              isArchived: status === "Archived",
              archivedAt: status === "Archived" ? new Date() : null,
              createdBy: user?._id || undefined,
            });

            await pkgDoc.save(session ? { session } : {});
            pkgSaved = true;
            return pkgDoc;
          } catch (saveErr) {
            if (saveErr.code === 11000 && attempt < maxRetries) {
              continue;
            }
            throw saveErr;
          }
        }
      } catch (innerErr) {
        // Manual compensating rollback if running outside a transaction (e.g. non-transactional deployment)
        if (!session) {
          if (pkgSaved && typeof Package.deleteOne === "function") {
            await Package.deleteOne({ _id: packageId }).catch((rollbackErr) => {
              console.error("[createPackage rollback] Failed to delete incomplete package:", rollbackErr.message);
            });
          }
          if (createdServiceIds.length > 0) {
            await Service.deleteMany({
              _id: { $in: createdServiceIds },
              packageId,
            }).catch((rollbackErr) => {
              console.error("[createPackage rollback] Failed to delete orphaned services:", rollbackErr.message);
            });
          }
        }
        throw innerErr;
      }
    });

    const populated = await Package.findById(createdPkg._id)
      .populate("customer")
      .populate({
        path: "services",
        populate: { path: "employee", select: "fullName role" },
      });

    const formatted = await formatPackageResponse(populated);

    return res.status(201).json({
      success: true,
      message: "Package created successfully",
      package: formatted,
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to create package",
    });
  }
};

/**
 * GET /api/packages
 * Lists packages with search, status/archived filtering, and pagination.
 */
export const getAllPackages = async (req, res) => {
  try {
    const {
      search = "",
      status = "",
      customerId = "",
      includeArchived = "false",
      page = "1",
      limit = "50",
      sortOrder = "newest",
    } = req?.query || {};

    const query = {};
    if (status && status !== "ALL") {
      query.status = status;
      if (status === "Archived") {
        query.isArchived = true;
      }
    } else if (includeArchived !== "true") {
      query.isArchived = { $ne: true };
    }

    if (customerId && mongoose.Types.ObjectId.isValid(customerId)) {
      query.customer = customerId;
    }

    const searchTrimmed = String(search || "").trim();
    if (searchTrimmed) {
      const regex = new RegExp(
        searchTrimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        "i",
      );
      query.$or = [
        { packageName: regex },
        { packageReference: regex },
        { customerName: regex },
        { customerPhone: regex },
        { "customerSnapshot.name": regex },
        { "customerSnapshot.phoneNo": regex },
      ];
    }

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(200, Math.max(1, parseInt(limit, 10) || 50));

    const sortSpec = getCreatedAtSortSpec(sortOrder);
    const [total, packages] = await Promise.all([
      Package.countDocuments(query),
      Package.find(query)
        .populate("customer", "fullName companyName phone email address gstNumber")
        .populate("services", "serviceName frequency status serviceDate nextServiceDate jobNo documentNumber amount totalAmount")
        .sort(sortSpec)
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum),
    ]);

    const pkgIds = packages.map((p) => p._id);
    const invoices =
      pkgIds.length > 0
        ? await Invoice.find({
            packageId: { $in: pkgIds },
            isDeleted: false,
          })
            .select("packageId invoiceNumber invoiceType totalAmount paymentStatus status createdAt")
            .sort({ createdAt: -1 })
        : [];

    const invoiceMap = new Map();
    for (const inv of invoices) {
      const key = String(inv.packageId);
      if (!invoiceMap.has(key)) invoiceMap.set(key, []);
      invoiceMap.get(key).push(inv);
    }

    const enrichedPackages = packages.map((p) => {
      const obj = p.toObject();
      obj.invoices = invoiceMap.get(String(p._id)) || [];
      return obj;
    });

    return res.status(200).json({
      success: true,
      packages: enrichedPackages,
      pagination: {
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.max(1, Math.ceil(total / limitNum)),
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch packages",
    });
  }
};

/**
 * GET /api/packages/:id
 * Fetches a single package with live populated Service records and linked Invoices.
 */
export const getPackageById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid package ID",
      });
    }

    const pkg = await Package.findById(id)
      .populate("customer")
      .populate({
        path: "services",
        populate: { path: "employee", select: "fullName role phone" },
      });

    if (!pkg) {
      return res.status(404).json({
        success: false,
        message: "Package not found",
      });
    }

    // Sync statuses for services belonging to this package so upcoming dates are always fresh
    if (Array.isArray(pkg.services) && pkg.services.length > 0) {
      await Promise.all(pkg.services.map((s) => syncServiceStatuses(s._id)));
      await pkg.populate({
        path: "services",
        populate: { path: "employee", select: "fullName role phone" },
      });
    }

    const formatted = await formatPackageResponse(pkg);

    return res.status(200).json({
      success: true,
      package: formatted,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch package details",
    });
  }
};

/**
 * PUT /api/packages/:id
 * Updates package metadata safely without breaking linked services or issued invoices.
 */
export const updatePackage = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid package ID",
      });
    }

    const existing = await Package.findById(id);
    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Package not found",
      });
    }

    const {
      packageName,
      description,
      totalAmount,
      startDate,
      endDate,
      status,
      customer,
    } = req.body;

    // Customer change protection when linked services or active invoices exist
    if (customer !== undefined && String(customer) !== String(existing.customer)) {
      if (!mongoose.Types.ObjectId.isValid(customer)) {
        return res.status(400).json({
          success: false,
          message: "Invalid customer ID",
        });
      }
      const activeInvoiceCount = await Invoice.countDocuments({
        packageId: existing._id,
        isDeleted: false,
      });
      if (existing.services.length > 0 || activeInvoiceCount > 0) {
        return res.status(400).json({
          success: false,
          message:
            "Cannot change customer once services or invoices are linked to this package",
        });
      }
      const newCustomer = await Customer.findById(customer);
      if (!newCustomer) {
        return res.status(404).json({
          success: false,
          message: "Customer not found",
        });
      }
      existing.customer = newCustomer._id;
      existing.customerName =
        newCustomer.fullName || newCustomer.companyName || "";
      existing.customerPhone = newCustomer.phone || "";
      existing.customerSnapshot = buildCustomerSnapshot(newCustomer);
    }

    let nameChanged = false;
    if (packageName !== undefined) {
      const trimmed = String(packageName).trim();
      if (!trimmed) {
        return res.status(400).json({
          success: false,
          message: "Package name cannot be empty",
        });
      }
      if (trimmed !== existing.packageName) {
        existing.packageName = trimmed;
        nameChanged = true;
      }
    }

    if (description !== undefined) {
      existing.description = String(description || "").trim();
    }

    if (totalAmount !== undefined) {
      const parsedTotal = Number(totalAmount);
      if (!Number.isFinite(parsedTotal) || parsedTotal < 0) {
        return res.status(400).json({
          success: false,
          message: "Package total amount must be a valid non-negative number",
        });
      }
      existing.totalAmount = parsedTotal;
    }

    if (startDate !== undefined) {
      const parsedStart = new Date(startDate);
      if (Number.isNaN(parsedStart.getTime())) {
        return res.status(400).json({
          success: false,
          message: "Invalid package start date",
        });
      }
      existing.startDate = parsedStart;
    }

    if (endDate !== undefined) {
      if (endDate === null || endDate === "") {
        existing.endDate = null;
      } else {
        const parsedEnd = new Date(endDate);
        if (Number.isNaN(parsedEnd.getTime())) {
          return res.status(400).json({
            success: false,
            message: "Invalid package end date",
          });
        }
        if (parsedEnd < existing.startDate) {
          return res.status(400).json({
            success: false,
            message: "End date cannot be earlier than start date",
          });
        }
        existing.endDate = parsedEnd;
      }
    }

    if (status !== undefined) {
      if (!VALID_PACKAGE_STATUSES.includes(status)) {
        return res.status(400).json({
          success: false,
          message: `Invalid package status "${status}"`,
        });
      }
      existing.status = status;
      existing.isArchived = status === "Archived";
      existing.archivedAt = status === "Archived" ? existing.archivedAt || new Date() : null;
    }

    await existing.save();

    if (nameChanged && existing.services.length > 0) {
      await Service.updateMany(
        { _id: { $in: existing.services }, packageId: existing._id },
        { $set: { "packageMeta.packageName": existing.packageName } },
      );
    }

    const populated = await Package.findById(existing._id)
      .populate("customer")
      .populate({
        path: "services",
        populate: { path: "employee", select: "fullName role phone" },
      });

    const formatted = await formatPackageResponse(populated);

    return res.status(200).json({
      success: true,
      message: "Package updated successfully",
      package: formatted,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to update package",
    });
  }
};

/**
 * POST /api/packages/:id/services
 * Creates one or more independent CRM Service documents and attaches them to the package.
 */
export const addServicesToPackage = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid package ID",
      });
    }

    const pkg = await Package.findById(id).populate("customer");
    if (!pkg) {
      return res.status(404).json({
        success: false,
        message: "Package not found",
      });
    }

    if (pkg.isArchived || pkg.status === "Cancelled") {
      return res.status(400).json({
        success: false,
        message: "Cannot add services to an archived or cancelled package",
      });
    }

    const items = Array.isArray(req.body.services)
      ? req.body.services
      : req.body.serviceName
      ? [req.body]
      : [];

    if (items.length === 0) {
      return res.status(400).json({
        success: false,
        message: "At least one service entry is required",
      });
    }

    const validationErr = validateServiceEntries(items);
    if (validationErr) {
      return res.status(400).json({
        success: false,
        message: validationErr,
      });
    }

    const customerDoc = pkg.customer;
    if (!customerDoc) {
      return res.status(404).json({
        success: false,
        message: "Package customer record not found",
      });
    }

    const user = req.admin || req.user || null;

    await runWithOptionalTransaction(async (session) => {
      const createdIds = [];
      try {
        const payloads = buildServicePayloadsForPackage({
          items,
          customerDoc,
          packageId: pkg._id,
          packageReference: pkg.packageReference,
          packageName: pkg.packageName,
          fallbackDate: pkg.startDate,
        });

        for (const sPayload of payloads) {
          const srv = await createServiceRecord(sPayload, {
            customerDoc,
            user,
            session,
          });
          createdIds.push(srv._id);
        }

        await Package.findByIdAndUpdate(
          pkg._id,
          { $addToSet: { services: { $each: createdIds } } },
          session ? { session } : {},
        );
      } catch (err) {
        if (!session && createdIds.length > 0) {
          await Service.deleteMany({
            _id: { $in: createdIds },
            packageId: pkg._id,
          }).catch((rollbackErr) => {
            console.error("[addServicesToPackage rollback] Failed to delete orphaned services:", rollbackErr.message);
          });
        }
        throw err;
      }
    });

    const refreshed = await Package.findById(pkg._id)
      .populate("customer")
      .populate({
        path: "services",
        populate: { path: "employee", select: "fullName role phone" },
      });

    const formatted = await formatPackageResponse(refreshed);

    return res.status(200).json({
      success: true,
      message: `${items.length} service(s) added to package`,
      package: formatted,
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to add services to package",
    });
  }
};

/**
 * DELETE /api/packages/:id/services/:serviceId
 * Detaches a service from a package WITHOUT deleting the underlying Service record.
 */
export const removeServiceFromPackage = async (req, res) => {
  try {
    const { id, serviceId } = req.params;
    if (
      !mongoose.Types.ObjectId.isValid(id) ||
      !mongoose.Types.ObjectId.isValid(serviceId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid package or service ID",
      });
    }

    const pkg = await Package.findById(id);
    if (!pkg) {
      return res.status(404).json({
        success: false,
        message: "Package not found",
      });
    }

    const existsInPkg = pkg.services.some(
      (sid) => String(sid?._id || sid) === String(serviceId),
    );
    if (!existsInPkg) {
      return res.status(404).json({
        success: false,
        message: "Service is not associated with this package",
      });
    }

    await Package.findByIdAndUpdate(id, {
      $pull: { services: new mongoose.Types.ObjectId(serviceId) },
    });

    // Clear package reference on the independent Service document without deleting it
    await Service.findByIdAndUpdate(serviceId, {
      $set: {
        packageId: null,
        packageMeta: { packageReference: "", packageName: "" },
      },
    });

    const refreshed = await Package.findById(id)
      .populate("customer")
      .populate({
        path: "services",
        populate: { path: "employee", select: "fullName role phone" },
      });

    const formatted = await formatPackageResponse(refreshed);

    return res.status(200).json({
      success: true,
      message:
        "Service removed from package. The underlying CRM service record has been preserved.",
      package: formatted,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to remove service from package",
    });
  }
};

/**
 * DELETE /api/packages/:id
 * Hard-deletes an empty Draft package with no invoices; otherwise archives safely
 * so linked CRM services, job numbers, payments, and issued invoices stay intact.
 */
export const deletePackage = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid package ID",
      });
    }

    const pkg = await Package.findById(id);
    if (!pkg) {
      return res.status(404).json({
        success: false,
        message: "Package not found",
      });
    }

    const activeInvoiceCount = await Invoice.countDocuments({
      packageId: pkg._id,
      isDeleted: false,
    });

    if (
      pkg.status === "Draft" &&
      (!pkg.services || pkg.services.length === 0) &&
      activeInvoiceCount === 0
    ) {
      await Package.findByIdAndDelete(pkg._id);
      return res.status(200).json({
        success: true,
        mode: "deleted",
        message: "Draft package permanently deleted",
      });
    }

    pkg.isArchived = true;
    pkg.archivedAt = pkg.archivedAt || new Date();
    pkg.status = "Archived";
    await pkg.save();

    return res.status(200).json({
      success: true,
      mode: "archived",
      message:
        "Package archived successfully. All linked services and invoices remain preserved.",
      package: pkg,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to delete/archive package",
    });
  }
};

/**
 * POST /api/packages/:id/invoice
 * Generates ONE consolidated invoice for the package representing package.totalAmount,
 * storing an immutable packageSnapshot so subsequent package edits never alter issued invoices.
 */
export const generatePackageInvoice = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid package ID",
      });
    }

    const pkg = await Package.findById(id)
      .populate("customer")
      .populate("services");

    if (!pkg) {
      return res.status(404).json({
        success: false,
        message: "Package not found",
      });
    }

    if (pkg.isArchived || pkg.status === "Cancelled") {
      return res.status(400).json({
        success: false,
        message: "Cannot generate an invoice for an archived or cancelled package",
      });
    }

    const existingInvoice = await Invoice.findOne({
      packageId: pkg._id,
      isDeleted: false,
      status: { $ne: "Cancelled" },
    });

    if (existingInvoice) {
      return res.status(409).json({
        success: false,
        exists: true,
        message: `Invoice ${existingInvoice.invoiceNumber} already exists for this package`,
        invoice: existingInvoice,
      });
    }

    const customer = pkg.customer;
    if (!customer) {
      return res.status(404).json({
        success: false,
        message: "Package customer record not found",
      });
    }

    const {
      invoiceType = "NON_GST",
      dueDate,
      billingPeriod,
      contractPeriod = "",
      workOrderNumber = "",
      workOrderDate,
      gstNumber = customer.gstNumber || "",
      particulars,
      premisesTreated,
      hsnCode,
      sacCode,
      cgstPercentage = 0,
      sgstPercentage = 0,
      igstPercentage = 0,
      amountInWords,
      notes = "",
    } = req.body;

    if (!["GST", "NON_GST"].includes(invoiceType)) {
      return res.status(400).json({
        success: false,
        message: "Invoice type must be GST or NON_GST",
      });
    }

    // Consolidated package invoice total uses ONLY the agreed package totalAmount
    const subtotal = Number(pkg.totalAmount || 0);
    const isGstInvoice = invoiceType === "GST";
    const rawCgstRate = isGstInvoice ? Number(cgstPercentage || 0) : 0;
    const rawSgstRate = isGstInvoice ? Number(sgstPercentage || 0) : 0;
    const rawIgstRate = isGstInvoice ? Number(igstPercentage || 0) : 0;

    const isInterState = rawIgstRate > 0;
    const cgstRate = isInterState ? 0 : rawCgstRate;
    const sgstRate = isInterState ? 0 : rawSgstRate;
    const igstRate = isInterState ? rawIgstRate : 0;

    const cgstAmount = (subtotal * cgstRate) / 100;
    const sgstAmount = (subtotal * sgstRate) / 100;
    const igstAmount = (subtotal * igstRate) / 100;

    const totalTax = cgstAmount + sgstAmount + igstAmount;
    const totalAmount = subtotal + totalTax;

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

    const liveServices = Array.isArray(pkg.services) ? pkg.services : [];
    const packageSnapshot = {
      packageReference: pkg.packageReference,
      packageName: pkg.packageName,
      description: pkg.description || "",
      totalAmount: pkg.totalAmount,
      services: liveServices.map((s) => ({
        serviceId: s._id,
        serviceName: s.serviceName || "",
        frequency: s.frequency || "",
        desc: s.desc || "",
        address: s.address || customer.address || "",
        serviceDate: s.serviceDate || null,
        jobNo: s.jobNo || "",
      })),
    };

    const userId = req.admin?._id || req.user?._id;
    let invoice;
    const maxRetries = 3;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const { documentNumber: invoiceNumber } = await generateDocumentNumber(
        "INVOICE",
        { invoiceType },
      );

      try {
        invoice = await Invoice.create({
          invoiceNumber,
          invoiceDate: new Date(),
          invoiceType,
          dueDate: dueDate || undefined,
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
          services: liveServices.map((s) => s._id),
          customServices: [],
          workOrderNumber,
          workOrderDate: workOrderDate || undefined,
          gstNumber: isGstInvoice ? gstNumber : "",
          particulars:
            particulars ||
            `${pkg.packageName} (${pkg.packageReference})`,
          premisesTreated: premisesTreated || customer.address || "",
          treatmentType: `${pkg.packageName} (${liveServices.length} Services)`,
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
          packageId: pkg._id,
          isPackageInvoice: true,
          packageSnapshot,
          ...(userId ? { generatedBy: userId } : {}),
        });
        break;
      } catch (createErr) {
        const isDuplicate =
          createErr.code === 11000 &&
          (createErr.keyPattern?.invoiceNumber ||
            (createErr.message &&
              createErr.message.includes("invoiceNumber")));
        if (isDuplicate && attempt < maxRetries) {
          continue;
        }
        throw createErr;
      }
    }

    const populatedInvoice = await invoice.populate([
      { path: "customer" },
      { path: "services" },
      { path: "generatedBy", select: "-password -refreshToken" },
    ]);

    return res.status(201).json({
      success: true,
      message: "Consolidated package invoice generated successfully",
      invoice: populatedInvoice,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to generate package invoice",
    });
  }
};
