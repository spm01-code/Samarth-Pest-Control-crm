import express from "express";
import {
  createPackage,
  getAllPackages,
  getPackageById,
  updatePackage,
  addServicesToPackage,
  removeServiceFromPackage,
  deletePackage,
  generatePackageInvoice,
} from "../controller/packageController.js";
import {
  requireAdmin,
  blockEmployeeMutations,
} from "../middleware/rbacMiddleware.js";

const router = express.Router();

// Employees may view & create packages and generate invoices, but cannot edit/delete/archive packages
router.use(blockEmployeeMutations);

// Allowed for Employee and Admin
router.get("/", getAllPackages);
router.get("/:id", getPackageById);
router.post("/create", createPackage);
router.post("/:id/invoice", generatePackageInvoice);

// Admin Only
router.put("/:id", requireAdmin, updatePackage);
router.post("/:id/services", requireAdmin, addServicesToPackage);
router.delete("/:id/services/:serviceId", requireAdmin, removeServiceFromPackage);
router.delete("/:id", requireAdmin, deletePackage);

export default router;
