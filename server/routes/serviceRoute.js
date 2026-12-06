import express from "express";
import {
  getAllServices,
  getService,
  createService,
  updateService,
  updateServiceUpcomingDate,
  deleteService,
  bulkDeleteServices,
  generateServiceDocx,
  generateServicePdf,
  recordServicePayment,
  updateServicePayment,
  deleteServicePayment,
} from "../controller/serviceController.js";
import { requireAdmin, blockEmployeeMutations } from "../middleware/rbacMiddleware.js";

const router = express.Router();

router.use(blockEmployeeMutations);

// Allowed for Employee and Admin
router.get("/", getAllServices);
router.get("/:id", getService);
router.get("/:id/docx", generateServiceDocx);
router.get("/:id/pdf", generateServicePdf);
router.post("/create", createService);
router.post("/:id/payment", recordServicePayment); // Permitted payment recording

// Admin Only
router.post("/bulk-delete", requireAdmin, bulkDeleteServices);
router.put("/:id", requireAdmin, updateService);
router.patch("/:id/upcoming-date", requireAdmin, updateServiceUpcomingDate);
router.put("/:id/payment/:paymentId", requireAdmin, updateServicePayment);
router.delete("/:id/payment/:paymentId", requireAdmin, deleteServicePayment);
router.delete("/:id", requireAdmin, deleteService);

export default router;
