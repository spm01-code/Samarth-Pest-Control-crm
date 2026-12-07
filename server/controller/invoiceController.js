import mongoose from "mongoose";
import Invoice from "../model/invoiceModel.js";
import Customer from "../model/customerModel.js";
import Service from "../model/serviceModel.js";
import CompanySetting from "../model/companySettingModel.js";
import { generateInvoiceDocx, normalizeDate, normalizeBillingPeriod } from "../utils/docGenerator.js";
import { convertDocxToPdf } from "../utils/docxToPdf.js";
import { generateDocumentNumber } from "../utils/documentNumberService.js";
import { executeBulkDelete } from "../utils/bulkDeleteHelper.js";
import {
  ACTIVE_INVOICE_FILTER,
  findActiveInvoiceByNormalizedNumber,
} from "../utils/invoiceNumberHelper.js";

export const numberToWords = (amount) => {
  const ones = [
    "",
    "One",
    "Two",
    "Three",
    "Four",
    "Five",
    "Six",
    "Seven",
    "Eight",
    "Nine",
    "Ten",
    "Eleven",
    "Twelve",
    "Thirteen",
    "Fourteen",
    "Fifteen",
    "Sixteen",
    "Seventeen",
    "Eighteen",
    "Nineteen",
  ];

  const tens = [
    "",
    "",
    "Twenty",
    "Thirty",
    "Forty",
    "Fifty",
    "Sixty",
    "Seventy",
    "Eighty",
    "Ninety",
  ];

  const convertBelowHundred = (number) => {
    if (number < 20) return ones[number];

    const ten = Math.floor(number / 10);
    const one = number % 10;

    return `${tens[ten]} ${ones[one]}`.trim();
  };

  const convertBelowThousand = (number) => {
    const hundred = Math.floor(number / 100);
    const rest = number % 100;

    if (hundred && rest) {
      return `${ones[hundred]} Hundred ${convertBelowHundred(rest)}`;
    }

    if (hundred) {
      return `${ones[hundred]} Hundred`;
    }

    return convertBelowHundred(rest);
  };

  const rupees = Math.round(Number(amount || 0));

  if (rupees === 0) return "Zero";

  const crore = Math.floor(rupees / 10000000);
  const lakh = Math.floor((rupees % 10000000) / 100000);
  const thousand = Math.floor((rupees % 100000) / 1000);
  const rest = rupees % 1000;

  let words = "";

  if (crore) words += `${convertBelowThousand(crore)} Crore `;
  if (lakh) words += `${convertBelowThousand(lakh)} Lakh `;
  if (thousand) words += `${convertBelowThousand(thousand)} Thousand `;
  if (rest) words += convertBelowThousand(rest);

  return words.trim();
};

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

    const isGstInvoice = invoiceType === "GST";
    const rawCgstRate = isGstInvoice ? Number(cgstPercentage || 0) : 0;
    const rawSgstRate = isGstInvoice ? Number(sgstPercentage || 0) : 0;
    const rawIgstRate = isGstInvoice ? Number(igstPercentage || 0) : 0;

    // Mutually exclusive tax calculation:
    // If IGST rate is specified (> 0), CGST and SGST must be 0.
    // If CGST or SGST is specified (> 0), IGST must be 0.
    const isInterState = rawIgstRate > 0;
    const cgstRate = isInterState ? 0 : rawCgstRate;
    const sgstRate = isInterState ? 0 : rawSgstRate;
    const igstRate = isInterState ? rawIgstRate : 0;

    const cgstAmount = (subtotal * cgstRate) / 100;
    const sgstAmount = (subtotal * sgstRate) / 100;
    const igstAmount = (subtotal * igstRate) / 100;

    const totalTax = cgstAmount + sgstAmount + igstAmount;

    const totalAmount = subtotal + totalTax;

    // Resolve default HSN / SAC codes from Company Settings for GST invoices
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
// GET ALL INVOICES
// ==========================

export const getInvoices = async (req, res) => {
  try {
    const filter = {
      isDeleted: false,
    };

    const { invoiceType } = req.query;
    if (invoiceType && ["GST", "NON_GST"].includes(invoiceType)) {
      filter.invoiceType = invoiceType;
    }

    const invoices = await Invoice.find(filter)
      .populate("customer")
      .populate("services")
      .populate("generatedBy", "-password -refreshToken")
      .sort({ createdAt: -1 });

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
    const invoice = await Invoice.findOne({
      _id: req.params.id,
      isDeleted: false,
    })
      .populate("customer")
      .populate("services")
      .populate("generatedBy", "-password -refreshToken");

    if (!invoice) {
      return res.status(404).json({
        success: false,
        message: "Invoice not found",
      });
    }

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
// UPDATE INVOICE
// ==========================

export const updateInvoice = async (req, res) => {
  try {
    const updateData = { ...req.body };

    // Validate invoice number uniqueness if updated
    if (updateData.invoiceNumber !== undefined) {
      const trimmedNumber = String(updateData.invoiceNumber).trim();
      if (!trimmedNumber) {
        return res.status(400).json({
          success: false,
          message: "Invoice number cannot be empty.",
        });
      }
      updateData.invoiceNumber = trimmedNumber;

      const duplicateInvoice = await findActiveInvoiceByNormalizedNumber(
        Invoice,
        trimmedNumber,
        req.params.id
      );
      if (duplicateInvoice) {
        return res.status(400).json({
          success: false,
          message:
            "This invoice number already exists. Please enter a different invoice number.",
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
        updateData.invoiceDate
      );
    }

    // Optional enum fields must be omitted when the form has no selection.
    // Mongoose validates an empty string as an enum value, which causes edits
    // to fail for invoices that do not yet have a payment method.
    if (!updateData.paymentMethod) {
      delete updateData.paymentMethod;
    }

    const isNonGstInvoice = updateData.invoiceType === "NON_GST";
    const hasUpdatedTaxRates = [
      "cgstPercentage",
      "sgstPercentage",
      "igstPercentage",
    ].some((field) => Object.hasOwn(updateData, field));

    if (isNonGstInvoice || hasUpdatedTaxRates) {
      const existingInvoice = await Invoice.findOne({
        _id: req.params.id,
        ...ACTIVE_INVOICE_FILTER,
      });
      if (!existingInvoice) {
        return res
          .status(404)
          .json({ success: false, message: "Invoice not found" });
      }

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
        updateData.totalTax = 0;
        updateData.totalAmount = existingInvoice.subtotal;
      } else {
        const rate = (field) => {
          const value = Number(
            updateData[field] ?? existingInvoice.tax?.[field] ?? 0,
          );
          return Number.isFinite(value) && value >= 0 ? value : 0;
        };
        let cgstPercentage = rate("cgstPercentage");
        let sgstPercentage = rate("sgstPercentage");
        let igstPercentage = rate("igstPercentage");

        // Mutually exclusive: if IGST > 0, CGST/SGST = 0; if CGST/SGST > 0, IGST = 0
        if (igstPercentage > 0) {
          cgstPercentage = 0;
          sgstPercentage = 0;
        } else if (cgstPercentage > 0 || sgstPercentage > 0) {
          igstPercentage = 0;
        }

        const cgstAmount = (existingInvoice.subtotal * cgstPercentage) / 100;
        const sgstAmount = (existingInvoice.subtotal * sgstPercentage) / 100;
        const igstAmount = (existingInvoice.subtotal * igstPercentage) / 100;

        updateData.tax = {
          cgstPercentage,
          cgstAmount,
          sgstPercentage,
          sgstAmount,
          igstPercentage,
          igstAmount,
        };
        updateData.totalTax = cgstAmount + sgstAmount + igstAmount;
        updateData.totalAmount = existingInvoice.subtotal + updateData.totalTax;
      }

      updateData.balanceAmount = Math.max(
        0,
        updateData.totalAmount -
          Number(updateData.amountPaid ?? existingInvoice.amountPaid ?? 0),
      );
      delete updateData.cgstPercentage;
      delete updateData.sgstPercentage;
      delete updateData.igstPercentage;
    }

    const invoice = await Invoice.findOneAndUpdate(
      { _id: req.params.id, ...ACTIVE_INVOICE_FILTER },
      updateData,
      {
        returnDocument: "after",
        runValidators: true,
      }
    )
      .populate("customer")
      .populate("services");

    if (!invoice) {
      return res.status(404).json({
        success: false,
        message: "Invoice not found",
      });
    }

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

