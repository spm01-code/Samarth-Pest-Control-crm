import mongoose from "mongoose";
import logAuditEvent from "./auditLogger.js";

const isTransactionUnsupportedError = (err) => {
  if (!err) return false;
  const candidates = [err, err.originalError, err.cause].filter(Boolean);
  return candidates.some((e) => {
    const msg = String(e.message || e.errmsg || "");
    return (
      e.code === 20 ||
      e.codeName === "IllegalOperation" ||
      msg.includes("Transaction numbers are only allowed on a replica set member") ||
      msg.includes("Sessions are not supported") ||
      msg.includes("does not support transactions") ||
      msg.includes("does not support retryable writes")
    );
  });
};

/**
 * Shared bulk-delete execution helper with ID validation, referential-integrity
 * pre-checks, optional MongoDB transactions (with standalone fallback),
 * audit logging, and detailed per-record success/failure reporting.
 */
export const executeBulkDelete = async ({
  req,
  res,
  Model,
  moduleName,
  entityLabel = "Record",
  extraQuery = {},
  validateItem = async () => ({ canDelete: true }),
  performDelete,
}) => {
  try {
    const rawIds = req.body?.ids;
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: `Please select at least one ${entityLabel.toLowerCase()} to delete.`,
        deletedCount: 0,
        deletedIds: [],
        failedCount: 0,
        failed: [],
      });
    }

    if (rawIds.length > 500) {
      return res.status(400).json({
        success: false,
        message: "Cannot bulk delete more than 500 records in a single request.",
        deletedCount: 0,
        deletedIds: [],
        failedCount: 0,
        failed: [],
      });
    }

    const uniqueIds = Array.from(
      new Set(rawIds.map((id) => String(id ?? "").trim()).filter(Boolean))
    );

    const validIds = [];
    const failed = [];

    for (const id of uniqueIds) {
      if (!mongoose.Types.ObjectId.isValid(id)) {
        failed.push({
          id,
          label: id,
          reason: "Invalid record ID format",
        });
      } else {
        validIds.push(id);
      }
    }

    if (validIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "No valid record IDs were provided.",
        deletedCount: 0,
        deletedIds: [],
        failedCount: failed.length,
        failed,
      });
    }

    const docs = await Model.find({
      _id: { $in: validIds },
      ...extraQuery,
    });

    const docMap = new Map(docs.map((d) => [String(d._id), d]));
    const deletableDocs = [];

    for (const id of validIds) {
      const doc = docMap.get(id);
      if (!doc) {
        failed.push({
          id,
          label: id,
          reason: `${entityLabel} not found or already deleted`,
        });
        continue;
      }

      const check = await validateItem(doc);
      if (check && check.canDelete === false) {
        failed.push({
          id,
          label: check.label || id,
          reason: check.reason || `${entityLabel} cannot be deleted due to dependent records`,
        });
        continue;
      }

      deletableDocs.push(doc);
    }

    const deletedIds = [];

    if (deletableDocs.length > 0) {
      const runBatch = async (session) => {
        for (const doc of deletableDocs) {
          await performDelete(doc, session);
          deletedIds.push(String(doc._id));
        }
      };

      let session = null;
      try {
        session = await mongoose.startSession();
        await session.withTransaction(async () => {
          await runBatch(session);
        });
      } catch (txErr) {
        if (isTransactionUnsupportedError(txErr)) {
          deletedIds.length = 0;
          await runBatch(null);
        } else {
          throw txErr;
        }
      } finally {
        if (session) {
          await session.endSession().catch(() => {});
        }
      }
    }

    logAuditEvent({
      req,
      action: `BULK_DELETE_${moduleName.toUpperCase()}`,
      module: moduleName,
      details: {
        requestedCount: uniqueIds.length,
        deletedCount: deletedIds.length,
        failedCount: failed.length,
        deletedIds,
        failed,
      },
      status: deletedIds.length > 0 ? "SUCCESS" : "BLOCKED",
    });

    const parts = [];
    if (deletedIds.length > 0) {
      parts.push(`${deletedIds.length} ${entityLabel.toLowerCase()}${deletedIds.length === 1 ? "" : "s"} processed`);
    }
    if (failed.length > 0) {
      parts.push(`${failed.length} skipped/failed`);
    }

    return res.status(200).json({
      success: deletedIds.length > 0,
      message: parts.join(", ") || "No records deleted",
      deletedCount: deletedIds.length,
      deletedIds,
      failedCount: failed.length,
      failed,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || `Failed to bulk delete ${entityLabel.toLowerCase()}s`,
      deletedCount: 0,
      deletedIds: [],
      failedCount: 0,
      failed: [],
    });
  }
};
