/**
 * Shared sorting helper for list endpoints across CRM modules.
 * Sorts primarily by `createdAt` with deterministic `_id` tie-breaking in the same direction.
 * Missing or unsupported `sortOrder` values safely fall back to "newest".
 */

export const VALID_SORT_ORDERS = Object.freeze(["newest", "oldest"]);

export const normalizeSortOrder = (rawOrder) => {
  if (typeof rawOrder !== "string") return "newest";
  const normalized = rawOrder.trim().toLowerCase();
  return normalized === "oldest" ? "oldest" : "newest";
};

export const getCreatedAtSortSpec = (rawOrder) => {
  const direction = normalizeSortOrder(rawOrder) === "oldest" ? 1 : -1;
  return { createdAt: direction, _id: direction };
};
