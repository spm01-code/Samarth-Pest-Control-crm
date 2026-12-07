/**
 * Shared Invoice Number Normalization & Active-Record Filter Utilities
 *
 * Ensures consistent active-record semantics and invoice number matching across:
 * - Invoice partial unique index (`partialFilterExpression: { isDeleted: false }`)
 * - Excel import validation & commit
 * - Invoice creation, update, and numbering sync workflows
 */

export const ACTIVE_INVOICE_FILTER = Object.freeze({ isDeleted: false });
export const INVOICE_PARTIAL_INDEX_NAME = "invoiceNumber_active_unique";

/**
 * Normalizes an invoice number for deterministic duplicate comparisons:
 * - Safely handles null / undefined
 * - Trims leading/trailing whitespace
 * - Collapses internal whitespace runs to a single space
 * - Converts to uppercase
 */
export function normalizeInvoiceNumber(val) {
  if (val === undefined || val === null) return "";
  return String(val).trim().replace(/\s+/g, " ").toUpperCase();
}

/**
 * Finds an active invoice matching the normalized invoice number.
 * Returns null if no active (isDeleted: false) match exists.
 */
export async function findActiveInvoiceByNormalizedNumber(
  InvoiceModel,
  rawInvoiceNumber,
  excludeId = null
) {
  const targetNorm = normalizeInvoiceNumber(rawInvoiceNumber);
  if (!targetNorm) return null;

  const query = { ...ACTIVE_INVOICE_FILTER };
  if (excludeId) {
    query._id = { $ne: excludeId };
  }

  const candidates = await InvoiceModel.find(query, "invoiceNumber isDeleted").lean();
  return (
    candidates.find(
      (doc) => normalizeInvoiceNumber(doc.invoiceNumber) === targetNorm
    ) || null
  );
}
