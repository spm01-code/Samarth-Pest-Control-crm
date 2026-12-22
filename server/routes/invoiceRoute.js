import express from "express";
import {
  createInvoice,
  generateNextInvoice,
  getInvoiceById,
  getInvoiceByServiceId,
  getInvoices,
  updateInvoice,
  deleteInvoice,
  bulkDeleteInvoices,
  generateInvoiceDocxFile,
  generateInvoicePdf,
} from "../controller/invoiceController.js";
import { requireAdmin, blockEmployeeMutations } from "../middleware/rbacMiddleware.js";

const router = express.Router();

router.use(blockEmployeeMutations);

// Allowed for Employee and Admin
router.post("/create", createInvoice);
router.post("/:invoiceId/generate-next", generateNextInvoice);
router.get("/service/:serviceId", getInvoiceByServiceId);
router.get("/:id/docx", generateInvoiceDocxFile);
router.get("/:id/pdf", generateInvoicePdf);
router.get("/", getInvoices);
router.get("/:id", getInvoiceById);

// Admin Only: Editing and deleting invoices
router.post("/bulk-delete", requireAdmin, bulkDeleteInvoices);
router.put("/:id", requireAdmin, updateInvoice);
router.delete("/:id", requireAdmin, deleteInvoice);

export default router;
