import { toast } from "./toast";

/**
 * Formats and displays toast feedback for bulk delete API results,
 * including partial failures with referential-integrity reasons.
 */
export function notifyBulkDeleteResult(result, entityPlural = "records") {
  const deletedCount = Number(result?.deletedCount || 0);
  const failed = Array.isArray(result?.failed) ? result.failed : [];
  const failedCount = Number(result?.failedCount ?? failed.length);

  if (deletedCount > 0 && failedCount === 0) {
    toast.success(`${deletedCount} ${entityPlural} deleted successfully.`);
    return;
  }

  if (deletedCount > 0 && failedCount > 0) {
    const reasons = failed
      .slice(0, 3)
      .map((f) => `${f.label || f.id}: ${f.reason}`)
      .join(" | ");
    const suffix = failedCount > 3 ? ` (+${failedCount - 3} more)` : "";
    toast.warning(
      `${deletedCount} deleted, ${failedCount} skipped (${reasons}${suffix})`
    );
    return;
  }

  if (failedCount > 0) {
    const reasons = failed
      .slice(0, 3)
      .map((f) => `${f.label || f.id}: ${f.reason}`)
      .join(" | ");
    const suffix = failedCount > 3 ? ` (+${failedCount - 3} more)` : "";
    toast.error(`Unable to delete selected ${entityPlural}: ${reasons}${suffix}`);
    return;
  }

  toast.info(result?.message || `No ${entityPlural} were deleted.`);
}
