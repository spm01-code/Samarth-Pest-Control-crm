import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, ".env") });
dotenv.config();
import dns from "dns";
if (dns.setDefaultResultOrder) {
  dns.setDefaultResultOrder("ipv4first");
}
import express from "express";
import mongoose from "mongoose";
import cors from "cors";
import cookieParser from "cookie-parser";
import customerRoutes from "./routes/customerRoute.js";
import employeeRoutes from "./routes/employeeRoute.js";
import serviceRoutes from "./routes/serviceRoute.js";
import adminRoutes from "./routes/adminRoute.js";
import invoiceRoutes from "./routes/invoiceRoute.js";
import quotationRoutes from "./routes/quotationRoute.js";
import attendanceRoutes from "./routes/attendanceRoute.js";
import renewalRoutes from "./routes/renewalRoute.js";
import authMiddleware from "./middleware/authMiddleware.js";
import templateRoutes from "./routes/templateRoute.js";
import companySettingRoutes from "./routes/companySettingRoute.js";
import importRoutes from "./routes/importRoute.js";
import jobNumberRoutes from "./routes/jobNumberRoute.js";
import packageRoutes from "./routes/packageRoute.js";

const app = express();
app.set("trust proxy", 1);
const PORT = process.env.PORT || 8000;

// Middlewares
// CORS
const defaultAllowedOrigins = [
  "https://spmdashboard.cloud",
  "https://www.spmdashboard.cloud",
  "http://localhost:5173",
  "http://localhost:3000",
];
const envAllowedOrigins = process.env.CLIENT_URL
  ? process.env.CLIENT_URL.split(",").map((origin) => origin.trim()).filter(Boolean)
  : [];
const allowedOrigins = Array.from(new Set([...defaultAllowedOrigins, ...envAllowedOrigins]));

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error("Not allowed by CORS"));
      }
    },
    credentials: true,
  }),
);

app.use(express.json({ limit: "50mb" }));
app.use(cookieParser());
app.use(express.urlencoded({ limit: "50mb", extended: true }));
// Database Connection
mongoose
  .connect(process.env.MONGO_URI, {
    serverSelectionTimeoutMS: 5000,
    retryWrites: false,
  })
  .then(async () => {
    console.log("MongoDB Connected");
    try {
      const Customer = await import("./model/customerModel.js").then((m) => m.default);
      try { await Customer.collection.dropIndex("phone_1"); } catch (e) {}
      try { await Customer.collection.createIndex({ phone: 1 }, { unique: true, sparse: true }); } catch (e) {}
      
      const { syncExistingDocumentSequences } = await import(
        "./utils/documentNumberService.js"
      );
      const { migrateDatabaseIndexes } = await import(
        "./utils/dbIndexMigration.js"
      );
      const { syncJobNumberSequences } = await import(
        "./utils/jobNumberService.js"
      );

      await migrateDatabaseIndexes(mongoose.connection.db);
      await syncJobNumberSequences();

      const [Invoice, Quotation, Renewal, Service, Package] = await Promise.all([
        import("./model/invoiceModel.js").then((m) => m.default),
        import("./model/quotationModel.js").then((m) => m.default),
        import("./model/renewalModel.js").then((m) => m.default),
        import("./model/serviceModel.js").then((m) => m.default),
        import("./model/packageModel.js").then((m) => m.default),
      ]);
      await syncExistingDocumentSequences({
        Invoice,
        Quotation,
        Renewal,
        Service,
        Package,
      });
    } catch (syncErr) {
      console.error("Initial sequence sync warning:", syncErr.message);
    }
  })
  .catch((err) => {
    console.log("DB Connection Error:", err);
  });

// Routes
app.get("/", (req, res) => {
  res.send("Hello");
});
app.get("/api", (req, res) => {
  res.status(200).json({
    success: true,
    message: "API is running",
  });
});
app.use("/api/admin", adminRoutes);
app.use("/api/secure-access", adminRoutes);
app.use("/api/customers", authMiddleware, customerRoutes);
app.use("/api/employees", authMiddleware, employeeRoutes);
app.use("/api/services", authMiddleware, serviceRoutes);
app.use("/api/invoices", authMiddleware, invoiceRoutes);
app.use("/api/quotations", authMiddleware, quotationRoutes);
app.use("/api/attendance", authMiddleware, attendanceRoutes);
app.use("/api/renewals", authMiddleware, renewalRoutes);
app.use("/api/packages", authMiddleware, packageRoutes);
app.use("/api/templates", templateRoutes);
app.use("/api/company-settings", companySettingRoutes);
app.use("/api/import", importRoutes);
app.use("/api/job-numbers", authMiddleware, jobNumberRoutes);

// Server
app.listen(PORT, (req, res) => {
  console.log(`App is running on port ${PORT}`);
});
