"use strict";

require("dotenv").config();

if (!process.env.DATABASE_URL) {
  console.warn("PERINGATAN: Environment variable DATABASE_URL belum diset!");
}
const express = require("express");
const path = require("path");
const cors = require("cors");
const compression = require("compression");

const uploadRoutes = require("./routes/upload.routes");
const jobsRoutes = require("./routes/jobs.routes");
const clientsRouter = require("./routes/clients");
const hspkRouter = require("./routes/hspk");
const projectsRouter = require("./routes/projects");
const prisma = require("./lib/prisma");
const activityLogger = require("./middleware/activityLogger");
const {
  startActivityArchiveScheduler,
} = require("./services/activityArchiveService");

const rabRoutes = require("./routes/crudGrub/rab.routes");
const rabGrub = require("./routes/crudGrub/rabGrub.routes");
const bvRabHistory = require("./routes/crudGrub/bvRabHistory.routes");

const BV_RAB_APPROVAL_ENABLED = process.env.BV_RAB_APPROVAL_ENABLED === "true";

const exportExcel = require("./routes/exportToFile/rabExport.routes");

const bv = require("./routes/crudGrub/bv.routes");
const workCategoryRouter = require("./routes/workCategories");

const app = express();

const allowedOrigins = [
  "https://divescorp.com",
  "https://www.divescorp.com",
  "http://localhost:3000",
  "http://localhost:5173",
  "http://localhost:4000",
];

if (process.env.CORS_ORIGIN) {
  process.env.CORS_ORIGIN.split(",").forEach((origin) => {
    const trimmed = origin.trim();
    if (trimmed && !allowedOrigins.includes(trimmed)) {
      allowedOrigins.push(trimmed);
    }
  });
}

const corsOptions = {
  origin: (origin, callback) => {
    // Izinkan permintaan tanpa header origin (seperti curl, mobile app, postman, server-to-server)
    if (!origin) return callback(null, true);
    if (
      allowedOrigins.includes(origin) ||
      (process.env.NODE_ENV !== "production" &&
        origin.startsWith("http://localhost"))
    ) {
      return callback(null, true);
    }
    return callback(new Error("Not allowed by CORS"));
  },
  credentials: true,
  exposedHeaders: ["Content-Disposition"],
};
app.use(cors(corsOptions));
app.use(
  compression({
    threshold: 1024,
    level: 5,
    filter: (req, res) => {
      const type = String(res.getHeader("Content-Type") || "");
      if (/pdf|octet-stream|spreadsheet|zip/i.test(type)) return false;
      return compression.filter(req, res);
    },
  }),
);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
// Audit global dipasang sebelum router API. GET biasa diabaikan oleh middleware.
app.use(activityLogger(prisma));

// RBAC enforcement global: verifikasi token + cek permission per halaman modul.
// Path /api/auth dikecualikan (login/register belum punya token).
const {
  moduleAccessGuard,
  attachProjectScope,
} = require("./middleware/moduleAccess");
const PUBLIC_API_PREFIXES = ["/api/auth", "/api/health", "/api/pdf-preview"];
app.use("/api", (req, res, next) => {
  const publicPath = PUBLIC_API_PREFIXES.some((prefix) =>
    (req.originalUrl || req.url || "").startsWith(prefix),
  );
  if (publicPath) return next();
  if (!req.headers.authorization?.startsWith("Bearer ")) {
    return res
      .status(401)
      .json({ error: "Anda belum login atau token tidak valid." });
  }
  const { verifyToken } = require("./middleware/auth");
  return verifyToken(req, res, () =>
    attachProjectScope(req, res, () => moduleAccessGuard()(req, res, next)),
  );
});

app.use(express.static("public"));

// Root endpoint: status kesehatan API
app.get("/", (req, res) => {
  res.json({
    status: "healthy",
    message: "Divescorp Backend API is running",
  });
});

app.get("/health", (req, res) => {
  res.json({
    status: "healthy",
    message: "Divescorp Backend API is running",
  });
});
app.use("/api", uploadRoutes);
app.use("/api", jobsRoutes);
app.use("/api/clients", clientsRouter);
app.use("/api/hspk", hspkRouter);
app.use("/api/projects", projectsRouter);

//pembuatan rab:
app.use("/api", rabRoutes);
app.use("/api", rabGrub);
app.use("/api", bvRabHistory);
if (BV_RAB_APPROVAL_ENABLED) {
  app.use("/api", require("./routes/crudGrub/bvRabApproval.routes"));
}

//export to file excel
app.use("/api", exportExcel);

//bv
app.use("/api", bv);

//work categories (master kategori pekerjaan dinamis)
app.use("/api/work-categories", workCategoryRouter);

app.use("/api", require("./routes/exportToFile/bvExport.routes"));
app.use("/api", require("./routes/exportToFile/fullExport.routes"));

app.use("/api", require("./routes/exportToFile/rabView.routes"));
app.use("/api", require("./routes/exportToFile/bvView.routes"));
app.use("/api", require("./routes/exportToFile/tsView.routes"));
app.use("/api", require("./routes/exportToFile/designQuotation.routes"));

//shedule
app.use("/api", require("./routes/crudGrub/timeSchedule.routes"));

//ts
app.use("/api", require("./routes/exportToFile/timeScheduleExport.routes"));

// material request pdf export
app.use("/api", require("./routes/exportToFile/materialRequestExport.routes"));

app.use("/api", require("./routes/exportToFile/pdfPreview.routes"));
app.use("/api/projects", require("./routes/exportToFile/joinOpnamePdf.routes"));
app.use(
  "/api/projects",
  require("./routes/exportToFile/joinOpnameExcel.routes"),
);
app.use("/api/projects", require("./routes/exportToFile/joinOpnameSubconPdf.routes"));
app.use(
  "/api/projects",
  require("./routes/exportToFile/joinOpnameSubconExcel.routes"),
);
app.use("/api", require("./routes/crudGrub/joinOpname.routes"));
app.use("/api", require("./routes/crudGrub/joinOpnameSubcon.routes"));

app.use("/api", require("./routes/crudGrub/survey.routes"));

app.use("/api", require("./routes/crudGrub/complain.routes"));
app.use("/api", require("./routes/crudGrub/bast.routes"));
app.use("/api", require("./routes/crudGrub/bast2.routes"));
app.use("/api", require("./routes/crudGrub/lapangan.routes"));
app.use("/api", require("./routes/crudGrub/rab.routes"));
app.use("/api", require("./routes/crudGrub/supplier.route"));
app.use("/api/auth", require("./routes/crudGrub/auth.routes"));
app.use("/api/security", require("./routes/crudGrub/security.routes"));
app.use("/api", require("./routes/crudGrub/spk.routes"));
app.use("/api/finance", require("./routes/crudGrub/finance.routes"));
app.use("/api", require("./routes/crudGrub/task.routes"));
app.use("/api", require("./routes/crudGrub/purchasing.routes"));
app.use(
  "/api",
  require("./routes/crudGrub/invoicePenjualanOperasional.routes"),
);
app.use("/api/gl-bank", require("./routes/crudGrub/glBank.routes"));

// 404 Handler untuk route yang tidak ditemukan
app.use((req, res) => {
  res.status(404).json({ error: "Route not found" });
});

app.use((err, req, res, next) => {
  if (err) {
    console.error(err);
    return res.status(400).json({ error: err.message || "Terjadi kesalahan." });
  }
  next();
});

const PORT = process.env.PORT || 4000;

/**
 * Penjaga skema untuk kolom baru yang belum ter-apply lewat `prisma migrate`
 * (database lama dibuat tanpa baseline migrasi, jadi `migrate deploy` gagal
 * dengan P3005 dan dibiarkan non-fatal oleh entrypoint).
 * Idempotent: aman dijalankan setiap boot, tidak menyentuh data.
 */
async function ensureSchemaColumns() {
  try {
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "JobComponent" ADD COLUMN IF NOT EXISTS "order" INTEGER NOT NULL DEFAULT 0',
    );
  } catch (error) {
    console.error("ensureSchemaColumns error:", error.message);
  }
}

// Jaring pengaman: satu request bermasalah (mis. gagal tulis riwayat) tidak boleh
// mematikan seluruh server. Cukup dicatat, proses tetap jalan.
process.on("unhandledRejection", (reason) => {
  console.error("Unhandled rejection:", reason?.message || reason);
});
process.on("uncaughtException", (error) => {
  console.error("Uncaught exception:", error?.message || error);
});

ensureSchemaColumns().finally(() => {
  startActivityArchiveScheduler(prisma);
  app.listen(PORT, () => {
    console.log(`HSPK/AHSP importer jalan di http://localhost:${PORT}`);
  });
});
