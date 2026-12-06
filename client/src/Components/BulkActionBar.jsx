import { createPortal } from "react-dom";
import { HiOutlineCheckCircle, HiOutlineTrash, HiOutlineXMark, HiOutlineExclamationTriangle } from "react-icons/hi2";
import { useScrollLock } from "../hooks/useScrollLock";

/**
 * Toolbar controls for entering selection mode and managing selected records.
 */
export function BulkSelectControls({
  selectionMode,
  selectedCount,
  totalVisibleCount = 0,
  allVisibleSelected = false,
  onEnterSelectionMode,
  onExitSelectionMode,
  onToggleAllVisible,
  onDeleteSelected,
  deleteLabel = "Delete Selected",
  showSelectAllButton = false,
}) {
  if (!selectionMode) {
    return (
      <button
        type="button"
        onClick={onEnterSelectionMode}
        disabled={totalVisibleCount === 0}
        className="px-4 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-medium text-sm flex items-center gap-2 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-xs"
      >
        <HiOutlineCheckCircle className="w-4 h-4 text-slate-500" />
        Select
      </button>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2 bg-slate-100 border border-slate-200 px-3 py-1.5 rounded-xl">
      <span className="text-xs font-semibold text-slate-700 px-2 py-1 bg-white rounded-lg border border-slate-200">
        {selectedCount} selected
      </span>

      {showSelectAllButton && onToggleAllVisible && (
        <button
          type="button"
          onClick={onToggleAllVisible}
          className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-semibold transition cursor-pointer"
        >
          {allVisibleSelected ? "Deselect All" : "Select All"}
        </button>
      )}

      <button
        type="button"
        onClick={onDeleteSelected}
        disabled={selectedCount === 0}
        className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-xs"
      >
        <HiOutlineTrash className="w-3.5 h-3.5" />
        {deleteLabel} ({selectedCount})
      </button>

      <button
        type="button"
        onClick={onExitSelectionMode}
        className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1 transition cursor-pointer"
      >
        <HiOutlineXMark className="w-3.5 h-3.5" />
        Cancel
      </button>
    </div>
  );
}

/**
 * Confirmation modal for bulk delete actions across all CRM modules.
 */
export function BulkDeleteConfirmModal({
  isOpen,
  onClose,
  onConfirm,
  count,
  entityLabel = "record",
  entityPlural = "records",
  description = "",
  actionVerb = "Delete",
  isDeleting = false,
}) {
  useScrollLock(isOpen);

  if (!isOpen) return null;

  const label = count === 1 ? entityLabel : entityPlural;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={() => !isDeleting && onClose()}
    >
      <div
        className="bg-white rounded-3xl w-full max-w-md shadow-2xl p-6 space-y-4 border border-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-full bg-red-100 text-red-600 flex items-center justify-center shrink-0">
            <HiOutlineExclamationTriangle className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-slate-900">
              Confirm Bulk {actionVerb}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              You have selected {count} {label}.
            </p>
          </div>
        </div>

        <p className="text-sm text-slate-700 leading-relaxed">
          Are you sure you want to {actionVerb.toLowerCase()}{" "}
          <strong className="text-slate-900">
            {count} {label}
          </strong>
          ?
        </p>

        {description && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
            {description}
          </div>
        )}

        <div className="flex justify-end gap-3 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            disabled={isDeleting}
            className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-100 text-sm font-semibold cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isDeleting}
            className="px-5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
          >
            <HiOutlineTrash className="w-4 h-4" />
            {isDeleting ? `${actionVerb === "Archive" ? "Archiving" : "Deleting"}...` : `${actionVerb} ${count} ${label}`}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
