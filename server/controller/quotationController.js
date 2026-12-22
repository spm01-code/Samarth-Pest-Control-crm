import mongoose from "mongoose";
import Quotation from "../model/quotationModel.js";
import Customer from "../model/customerModel.js";
import CompanySetting from "../model/companySettingModel.js";

import { generateQuotationDocx as generateQuotationDocxFile } from "../utils/docGenerator.js";
import { convertDocxToPdf } from "../utils/docxToPdf.js";
import { generateDocumentNumber } from "../utils/documentNumberService.js";
import { sanitizeItemsPaymentBasis } from "../utils/paymentBasisHelper.js";
import { executeBulkDelete } from "../utils/bulkDeleteHelper.js";
import { getCreatedAtSortSpec } from "../utils/sortHelper.js";

// ============================================================
// HELPER
// ============================================================

const populateQuotation = (query) => {
  return query.populate("customer").populate("services");
};

const MAX_QUOTATION_AMOUNT = 999999999999.99;

const parseTotalQuotationAmount = (rawValue) => {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === "") {
    return {
      valid: false,
      message: "Total Quotation Amount (₹) is required.",
    };
  }

  const rawStr = String(rawValue).trim();
  if (!/^-?\d+(\.\d+)?$/.test(rawStr)) {
    return {
      valid: false,
      message: "Total Quotation Amount (₹) must be a valid numeric amount.",
    };
  }

  const num = Number(rawStr);
  if (!Number.isFinite(num)) {
    return {
      valid: false,
      message: "Total Quotation Amount (₹) must be a valid numeric amount.",
    };
  }

  if (num <= 0) {
    return {
      valid: false,
      message: "Total Quotation Amount (₹) must be greater than zero.",
    };
  }

  const decimalPart = rawStr.includes(".") ? rawStr.split(".")[1] : "";
  if (decimalPart.length > 2) {
    return {
      valid: false,
      message: "Total Quotation Amount (₹) can have at most 2 decimal places.",
    };
  }

  if (num > MAX_QUOTATION_AMOUNT) {
    return {
      valid: false,
      message: "Total Quotation Amount (₹) exceeds the maximum supported value.",
    };
  }

  return { valid: true, value: Number(num.toFixed(2)) };
};

const sanitizeQuotationServices = (services) => {
  if (!Array.isArray(services)) {
    return { valid: true, items: services };
  }

  const sanitized = [];
  for (let i = 0; i < services.length; i++) {
    const service = services[i];
    if (!service || typeof service !== "object") {
      sanitized.push(service);
      continue;
    }

    const copy = { ...service };
    const rawCost = copy.cost !== undefined ? copy.cost : copy.amount;

    if (rawCost === undefined || rawCost === null || String(rawCost).trim() === "") {
      copy.cost = null;
    } else {
      const costStr = String(rawCost).trim();
      if (!/^-?\d+(\.\d+)?$/.test(costStr)) {
        return {
          valid: false,
          message: `Service #${i + 1} cost must be a valid number or left blank.`,
        };
      }
      const costNum = Number(costStr);
      if (!Number.isFinite(costNum) || costNum < 0) {
        return {
          valid: false,
          message: `Service #${i + 1} cost must be a non-negative number or left blank.`,
        };
      }
      const decimalPart = costStr.includes(".") ? costStr.split(".")[1] : "";
      if (decimalPart.length > 2) {
        return {
          valid: false,
          message: `Service #${i + 1} cost can have at most 2 decimal places.`,
        };
      }
      if (costNum > MAX_QUOTATION_AMOUNT) {
        return {
          valid: false,
          message: `Service #${i + 1} cost exceeds the maximum supported value.`,
        };
      }
      copy.cost = Number(costNum.toFixed(2));
    }

    sanitized.push(copy);
  }

  return { valid: true, items: sanitized };
};

// ============================================================
// CREATE QUOTATION
// ============================================================

export const createQuotation = async (req, res) => {
  try {
    const rawType = String(req.body.quotationType || "PC").toUpperCase();
    const quotationType = rawType.includes("ATT") ? "ATT" : "PC";
    const documentType =
      quotationType === "ATT" ? "ATT_QUOTATION" : "PC_QUOTATION";

    let customerSnapshot = undefined;
    const bodyCopy = { ...req.body };
    delete bodyCopy.totalAmount;

    let validatedTotalAmount = undefined;
    if (quotationType === "PC") {
      const parsedTotal = parseTotalQuotationAmount(req.body.totalAmount);
      if (!parsedTotal.valid) {
        return res.status(400).json({
          success: false,
          message: parsedTotal.message,
        });
      }
      validatedTotalAmount = parsedTotal.value;
    } else if (
      req.body.totalAmount !== undefined &&
      req.body.totalAmount !== null &&
      String(req.body.totalAmount).trim() !== ""
    ) {
      const parsedTotal = parseTotalQuotationAmount(req.body.totalAmount);
      if (!parsedTotal.valid) {
        return res.status(400).json({
          success: false,
          message: parsedTotal.message,
        });
      }
      validatedTotalAmount = parsedTotal.value;
    }

    if (Array.isArray(bodyCopy.services)) {
      const sanitizedCosts = sanitizeQuotationServices(bodyCopy.services);
      if (!sanitizedCosts.valid) {
        return res.status(400).json({
          success: false,
          message: sanitizedCosts.message,
        });
      }
      const sanitizedServices = sanitizeItemsPaymentBasis(sanitizedCosts.items);
      if (!sanitizedServices.valid) {
        return res.status(400).json({
          success: false,
          message: sanitizedServices.error,
        });
      }
      bodyCopy.services = sanitizedServices.items;
    }

    if (Array.isArray(bodyCopy.treatments)) {
      const sanitizedTreatments = sanitizeItemsPaymentBasis(bodyCopy.treatments);
      if (!sanitizedTreatments.valid) {
        return res.status(400).json({
          success: false,
          message: sanitizedTreatments.error,
        });
      }
      bodyCopy.treatments = sanitizedTreatments.items;
    }

    if (bodyCopy.customer && mongoose.Types.ObjectId.isValid(bodyCopy.customer)) {
      const cust = await Customer.findById(bodyCopy.customer).lean();
      if (cust) {
        bodyCopy.customer = cust._id;
        customerSnapshot = {
          jobNo: cust.jobNo || cust.archivedJobNo || "",
          fullName: cust.fullName || "",
          companyName: cust.companyName || "",
          customerName: cust.fullName || cust.companyName || "",
          address: cust.address || bodyCopy.premises || "",
          phone: cust.phone || "",
          email: cust.email || "",
          gstNumber: cust.gstNumber || "",
          contactPerson: cust.contactPerson || "",
          snapshotTakenAt: new Date(),
        };
      } else {
        delete bodyCopy.customer;
      }
    } else {
      delete bodyCopy.customer;
    }

    // If no existing customer reference, construct manual customer snapshot
    if (!customerSnapshot) {
      const snapInput = bodyCopy.customerSnapshot || {};
      const custName = (
        snapInput.fullName ||
        snapInput.customerName ||
        snapInput.companyName ||
        bodyCopy.customerName ||
        bodyCopy.fullName ||
        bodyCopy.companyName ||
        ""
      ).trim();

      if (!custName) {
        return res.status(400).json({
          success: false,
          message: "Customer name is required for quotation.",
        });
      }

      customerSnapshot = {
        jobNo: snapInput.jobNo || "",
        fullName: custName,
        customerName: custName,
        companyName: snapInput.companyName || bodyCopy.companyName || "",
        address: snapInput.address || bodyCopy.address || bodyCopy.premises || "",
        phone: snapInput.phone || bodyCopy.phone || "",
        email: snapInput.email || bodyCopy.email || "",
        gstNumber: snapInput.gstNumber || bodyCopy.gstNumber || "",
        contactPerson: snapInput.contactPerson || bodyCopy.contactPerson || "",
        snapshotTakenAt: new Date(),
      };
    }

    if (quotationType === "ATT") {
      if (bodyCopy.subject === undefined || bodyCopy.subject === null) {
        bodyCopy.subject =
          "Quotation for Anti-termite treatment with 10 Years Warranty for Proposed Construction";
      }
      if (bodyCopy.specification === undefined || bodyCopy.specification === null) {
        bodyCopy.specification =
          "Providing Material and Labour For injecting Chemical Emulsion For Pre-Constructional Anti Termite Treatment. As Per 6313 (Part II) 2013";
      }
      if (bodyCopy.equipment === undefined || bodyCopy.equipment === null) {
        bodyCopy.equipment =
          "Sprayers & Sprinklers Will Be Used To Ensure Proper Penetration Of Chemicals Into the Earth.";
      }
    }

    let quotation;
    const maxRetries = 3;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const { documentNumber: quotationNumber } = await generateDocumentNumber(
        documentType
      );

      try {
        quotation = await Quotation.create({
          ...bodyCopy,
          ...(validatedTotalAmount !== undefined ? { totalAmount: validatedTotalAmount } : {}),
          customerSnapshot,
          quotationType,
          quotationNumber,
        });
        break;
      } catch (err) {
        if (err.code === 11000 && attempt < maxRetries) {
          console.warn(`Duplicate quotationNumber ${quotationNumber} encountered, retrying (${attempt}/${maxRetries})...`);
          continue;
        }
        throw err;
      }
    }

    const populatedQuotation = await populateQuotation(
      Quotation.findById(quotation._id),
    );

    return res.status(201).json({
      success: true,
      message: "Quotation created successfully.",
      quotation: populatedQuotation,
    });
  } catch (error) {
    console.error("Create quotation error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

// ============================================================
// GET ALL QUOTATIONS
// ============================================================

export const getQuotations = async (req, res) => {
  try {
    const sortSpec = getCreatedAtSortSpec(req?.query?.sortOrder);
    const quotations = await populateQuotation(
      Quotation.find().sort(sortSpec),
    );

    return res.status(200).json({
      success: true,
      quotations,
    });
  } catch (error) {
    console.error("Get quotations error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

// ============================================================
// GET SINGLE QUOTATION
// ============================================================

export const getQuotation = async (req, res) => {
  try {
    const quotation = await populateQuotation(
      Quotation.findById(req.params.id),
    );

    if (!quotation) {
      return res.status(404).json({
        success: false,
        message: "Quotation not found.",
      });
    }

    return res.status(200).json({
      success: true,
      quotation,
    });
  } catch (error) {
    console.error("Get quotation error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

// ============================================================
// GET CUSTOMER QUOTATIONS
// ============================================================

export const getCustomerQuotations = async (req, res) => {
  try {
    const quotations = await populateQuotation(
      Quotation.find({
        customer: req.params.customerId,
      }).sort({ createdAt: -1 }),
    );

    return res.status(200).json({
      success: true,
      quotations,
    });
  } catch (error) {
    console.error("Get customer quotations error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

// ============================================================
// UPDATE QUOTATION
// ============================================================

export const updateQuotation = async (req, res) => {
  try {
    const existingQuotation = await Quotation.findById(req.params.id);
    if (!existingQuotation) {
      return res.status(404).json({
        success: false,
        message: "Quotation not found.",
      });
    }

    const updateData = { ...req.body };
    const effectiveType = existingQuotation.quotationType || "PC";

    if (Object.hasOwn(updateData, "totalAmount")) {
      const rawTotal = updateData.totalAmount;
      if (effectiveType === "PC") {
        const parsedTotal = parseTotalQuotationAmount(rawTotal);
        if (!parsedTotal.valid) {
          return res.status(400).json({
            success: false,
            message: parsedTotal.message,
          });
        }
        updateData.totalAmount = parsedTotal.value;
      } else if (
        rawTotal === undefined ||
        rawTotal === null ||
        String(rawTotal).trim() === ""
      ) {
        delete updateData.totalAmount;
      } else {
        const parsedTotal = parseTotalQuotationAmount(rawTotal);
        if (!parsedTotal.valid) {
          return res.status(400).json({
            success: false,
            message: parsedTotal.message,
          });
        }
        updateData.totalAmount = parsedTotal.value;
      }
    }

    if (Array.isArray(updateData.services)) {
      const sanitizedCosts = sanitizeQuotationServices(updateData.services);
      if (!sanitizedCosts.valid) {
        return res.status(400).json({
          success: false,
          message: sanitizedCosts.message,
        });
      }
      const sanitizedServices = sanitizeItemsPaymentBasis(sanitizedCosts.items);
      if (!sanitizedServices.valid) {
        return res.status(400).json({
          success: false,
          message: sanitizedServices.error,
        });
      }
      updateData.services = sanitizedServices.items;
    }
    if (Array.isArray(updateData.treatments)) {
      const sanitizedTreatments = sanitizeItemsPaymentBasis(updateData.treatments);
      if (!sanitizedTreatments.valid) {
        return res.status(400).json({
          success: false,
          message: sanitizedTreatments.error,
        });
      }
      updateData.treatments = sanitizedTreatments.items;
    }

    // Handle customer reference and customerSnapshot
    if (updateData.customer && mongoose.Types.ObjectId.isValid(updateData.customer)) {
      const cust = await Customer.findById(updateData.customer).lean();
      if (cust) {
        updateData.customer = cust._id;
        updateData.customerSnapshot = {
          jobNo: cust.jobNo || cust.archivedJobNo || "",
          fullName: cust.fullName || "",
          companyName: cust.companyName || "",
          customerName: cust.fullName || cust.companyName || "",
          address: cust.address || updateData.premises || existingQuotation.premises || "",
          phone: cust.phone || "",
          email: cust.email || "",
          gstNumber: cust.gstNumber || "",
          contactPerson: cust.contactPerson || "",
          snapshotTakenAt: new Date(),
        };
      } else {
        updateData.customer = null;
      }
    } else if (updateData.customer === "" || updateData.customer === null) {
      updateData.customer = null;
      const snapInput = updateData.customerSnapshot || {};
      const existingSnap = existingQuotation.customerSnapshot || {};
      const custName = (
        snapInput.fullName ||
        snapInput.customerName ||
        snapInput.companyName ||
        updateData.customerName ||
        existingSnap.fullName ||
        existingSnap.companyName ||
        ""
      ).trim();

      updateData.customerSnapshot = {
        ...existingSnap,
        ...snapInput,
        fullName: custName || existingSnap.fullName || "",
        customerName: custName || existingSnap.customerName || "",
        companyName: snapInput.companyName !== undefined ? snapInput.companyName : (existingSnap.companyName || ""),
        address: snapInput.address !== undefined ? snapInput.address : (updateData.premises || existingSnap.address || ""),
        phone: snapInput.phone !== undefined ? snapInput.phone : (existingSnap.phone || ""),
        email: snapInput.email !== undefined ? snapInput.email : (existingSnap.email || ""),
        gstNumber: snapInput.gstNumber !== undefined ? snapInput.gstNumber : (existingSnap.gstNumber || ""),
        contactPerson: snapInput.contactPerson !== undefined ? snapInput.contactPerson : (existingSnap.contactPerson || ""),
        snapshotTakenAt: new Date(),
      };
    } else if (updateData.customerSnapshot) {
      const existingSnap = existingQuotation.customerSnapshot || {};
      updateData.customerSnapshot = {
        ...existingSnap,
        ...updateData.customerSnapshot,
        snapshotTakenAt: new Date(),
      };
    }

    const updatedQuotation = await Quotation.findByIdAndUpdate(
      req.params.id,
      updateData,
      {
        new: true,
        runValidators: true,
      },
    );

    if (!updatedQuotation) {
      return res.status(404).json({
        success: false,
        message: "Quotation not found.",
      });
    }

    const quotation = await populateQuotation(
      Quotation.findById(updatedQuotation._id),
    );

    return res.status(200).json({
      success: true,
      message: "Quotation updated successfully.",
      quotation,
    });
  } catch (error) {
    console.error("Update quotation error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

// ============================================================
// DELETE QUOTATION
// ============================================================

export const deleteQuotation = async (req, res) => {
  try {
    const quotation = await Quotation.findById(req.params.id);

    if (!quotation) {
      return res.status(404).json({
        success: false,
        message: "Quotation not found.",
      });
    }

    await quotation.deleteOne();

    return res.status(200).json({
      success: true,
      message: "Quotation deleted successfully.",
    });
  } catch (error) {
    console.error("Delete quotation error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

// Bulk Delete Quotations
export const bulkDeleteQuotations = async (req, res) => {
  return executeBulkDelete({
    req,
    res,
    Model: Quotation,
    moduleName: "Quotations",
    entityLabel: "Quotation",
    performDelete: async (doc, session) => {
      await Quotation.deleteOne({ _id: doc._id }, session ? { session } : {});
    },
  });
};

// ============================================================
// GENERATE QUOTATION DOCX
// ============================================================

export const generateQuotationDocx = async (req, res) => {
  try {
    // --------------------------------------------------------
    // Find quotation
    // --------------------------------------------------------

    const quotation = await populateQuotation(
      Quotation.findById(req.params.id),
    );

    if (!quotation) {
      return res.status(404).json({
        success: false,
        message: "Quotation not found.",
      });
    }

    // --------------------------------------------------------
    // Generate DOCX using shared generator
    // --------------------------------------------------------

    const result = await generateQuotationDocxFile(quotation);

    // --------------------------------------------------------
    // File name
    // --------------------------------------------------------

    const quotationNumber =
      quotation.quotationNumber ||
      quotation.quoteNumber ||
      quotation.number ||
      `quotation-${quotation._id}`;

    const fileName = `${quotationNumber}.docx`;

    if (result.isPdfDirect) {
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${quotationNumber}.pdf"`);
      res.setHeader("Content-Length", result.buffer.length);
      return res.send(result.buffer);
    }

    // --------------------------------------------------------
    // Response headers
    // --------------------------------------------------------

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );

    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);

    res.setHeader("Content-Length", result.buffer.length);

    // --------------------------------------------------------
    // Send DOCX
    // --------------------------------------------------------

    return res.send(result.buffer);
  } catch (error) {
    console.error("Generate quotation DOCX error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

export const generateQuotationPdf = async (req, res) => {
  try {
    const quotation = await populateQuotation(
      Quotation.findById(req.params.id),
    );

    if (!quotation) {
      return res.status(404).json({
        success: false,
        message: "Quotation not found.",
      });
    }

    const docxResult = await generateQuotationDocxFile(quotation);

    const quotationNumber =
      quotation.quotationNumber ||
      quotation.quoteNumber ||
      quotation.number ||
      `quotation-${quotation._id}`;

    const fileName = `${quotationNumber}.pdf`;

    if (docxResult.isPdfDirect) {
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="${fileName}"`);
      res.setHeader("Content-Length", docxResult.buffer.length);
      return res.send(docxResult.buffer);
    }

    const pdfBuffer = await convertDocxToPdf(docxResult.buffer);

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${fileName}"`);
    res.setHeader("Content-Length", pdfBuffer.length);

    return res.send(pdfBuffer);
  } catch (error) {
    console.error("Generate quotation PDF error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};
