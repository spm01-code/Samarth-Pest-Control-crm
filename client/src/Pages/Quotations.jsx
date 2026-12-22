import { useEffect, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import { FaPlus } from "react-icons/fa";
import { HiOutlineEye, HiOutlineUser, HiOutlineTrash } from "react-icons/hi2";
import { fetchQuotations, deleteQuotation, bulkDeleteQuotations } from "../slices/quotationSlice";
import CreateQuotationModal from "../Components/CreateQuotationModel";
import { toast } from "../utils/toast";
import { getErrorMessage } from "../utils/errorHandler";
import TooltipCell from "../Components/TooltipCell";
import DataTable from "../Components/DataTable";
import SortOrderSelect from "../Components/SortOrderSelect";
import { formatDateOnly as formatDate } from "../utils/dateUtils";
import usePermission from "../hooks/usePermission";
import useBulkSelection from "../hooks/useBulkSelection";
import {
  BulkSelectControls,
  BulkDeleteConfirmModal,
} from "../Components/BulkActionBar";
import { notifyBulkDeleteResult } from "../utils/bulkDeleteToast";

function Quotations() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { isAdmin } = usePermission();

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [createType, setCreateType] = useState("PC");
  const [statusFilter, setStatusFilter] = useState("All");
  const [typeFilter, setTypeFilter] = useState("All");
  const [search, setSearch] = useState("");
  const [showBulkConfirm, setShowBulkConfirm] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);

  const { quotations, loading, error, sortOrder = "newest" } = useSelector(
    (state) => state.quotation,
  );

  useEffect(() => {
    dispatch(fetchQuotations());
  }, [dispatch]);

  const quotationList = Array.isArray(quotations) ? quotations : [];

  const filteredQuotations = quotationList.filter((quotation) => {
    const matchesStatus =
      statusFilter === "All" ? true : quotation.status === statusFilter;

    const qType = quotation.quotationType || "PC";
    const matchesType =
      typeFilter === "All" ? true : qType === typeFilter;

    const searchLower = search.toLowerCase();
    const snap = quotation.customerSnapshot || {};
    const custFullName = quotation.customer?.fullName || snap.fullName || snap.customerName || "";
    const custCompany = quotation.customer?.companyName || snap.companyName || "";
    const custPhone = quotation.customer?.phone || snap.phone || "";
    const custAltPhone = quotation.customer?.alternatePhone || snap.alternatePhone || "";

    const matchesSearch =
      (quotation.quotationNumber?.toLowerCase() || "").includes(searchLower) ||
      custFullName.toLowerCase().includes(searchLower) ||
      custCompany.toLowerCase().includes(searchLower) ||
      custPhone.includes(search) ||
      custAltPhone.includes(search) ||
      (quotation.premises?.toLowerCase() || "").includes(searchLower) ||
      (quotation.billingTerm?.toLowerCase() || "").includes(searchLower) ||
      qType.toLowerCase().includes(searchLower);

    return matchesStatus && matchesType && matchesSearch;
  });

  const {
    selectionMode,
    selectedIds,
    selectedSet,
    selectedCount,
    allVisibleSelected,
    enterSelectionMode,
    exitSelectionMode,
    toggleOne,
    toggleAllVisible,
  } = useBulkSelection(filteredQuotations);

  const handleConfirmBulkDelete = async () => {
    if (isBulkDeleting || selectedCount === 0) return;
    try {
      setIsBulkDeleting(true);
      const res = await dispatch(bulkDeleteQuotations(selectedIds)).unwrap();
      notifyBulkDeleteResult(res, "quotations");
      setShowBulkConfirm(false);
      exitSelectionMode();
      dispatch(fetchQuotations());
    } catch (err) {
      toast.error(getErrorMessage(err, "Failed to delete selected quotations."));
    } finally {
      setIsBulkDeleting(false);
    }
  };

  const handleDelete = async (id) => {
    const confirmDelete = window.confirm(
      "Are you sure you want to delete this quotation?",
    );

    if (!confirmDelete) return;

    try {
      await dispatch(deleteQuotation(id)).unwrap();
      toast.success("Quotation deleted successfully.");
    } catch (error) {
      toast.error(
        getErrorMessage(
          error,
          "Failed to delete quotation. Please try again."
        )
      );
    }
  };

  const getStatusCount = (status) => {
    if (status === "All") {
      return quotationList.length;
    }

    return quotationList.filter((quotation) => quotation.status === status)
      .length;
  };

  const getTypeCount = (type) => {
    if (type === "All") return quotationList.length;
    return quotationList.filter((q) => (q.quotationType || "PC") === type).length;
  };

  const getStatusClass = (status) => {
    if (status === "Draft") {
      return "bg-gray-100 text-gray-700";
    }

    if (status === "Sent") {
      return "bg-blue-100 text-blue-700";
    }

    if (status === "Accepted") {
      return "bg-green-100 text-green-700";
    }

    if (status === "Rejected") {
      return "bg-red-100 text-red-700";
    }

    return "bg-slate-100 text-slate-700";
  };

  return (
    <div className="min-h-screen bg-[#f5f7fb] p-4 sm:p-6 lg:p-8">
      <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 mb-6">
        <div>
          <h1 className="text-3xl font-bold">Quotations</h1>

          <p className="text-gray-500 mt-1">Manage and track PC and ATT quotations</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => {
              setCreateType("PC");
              setIsCreateOpen(true);
            }}
            className="bg-blue-800/80 text-white hover:bg-blue-600 px-4 py-2.5 rounded-lg flex items-center gap-2 text-sm font-medium transition cursor-pointer"
          >
            <FaPlus /> Create PC Quotation
          </button>
          <button
            onClick={() => {
              setCreateType("ATT");
              setIsCreateOpen(true);
            }}
            className="bg-amber-600 text-white hover:bg-amber-700 px-4 py-2.5 rounded-lg flex items-center gap-2 text-sm font-medium transition cursor-pointer shadow-sm"
          >
            <FaPlus /> Create ATT Quotation
          </button>
        </div>
      </div>

      <div className="bg-white rounded-xl shadow-sm p-4 mb-6 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <input
            type="text"
            placeholder="Search by Quotation No, Customer, Premises..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full sm:flex-1 sm:max-w-md px-4 py-2.5 rounded-lg border border-slate-300 bg-white outline-none focus:border-blue-600 text-sm"
          />
          <SortOrderSelect
            id="quotations-sort-order"
            value={sortOrder}
            onChange={(nextOrder) => {
              if (nextOrder === sortOrder) return;
              dispatch(fetchQuotations(nextOrder));
            }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
          <span className="text-xs font-semibold text-slate-400 uppercase tracking-wide mr-1">Status:</span>
          {["All", "Draft", "Sent", "Accepted", "Rejected"].map((status) => (
            <button
              key={status}
              onClick={() => setStatusFilter(status)}
              className={`whitespace-nowrap px-3.5 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                statusFilter === status
                  ? "bg-blue-600 text-white shadow-xs"
                  : "bg-slate-100 hover:bg-slate-200 text-slate-700"
              }`}
            >
              {status} ({getStatusCount(status)})
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-400 uppercase mr-1">Type:</span>
            {[
              { key: "All", label: "All Quotations" },
              { key: "PC", label: "PC (Pest Control)" },
              { key: "ATT", label: "ATT (Anti-Termite)" },
            ].map((type) => (
              <button
                key={type.key}
                onClick={() => setTypeFilter(type.key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                  typeFilter === type.key
                    ? type.key === "ATT"
                      ? "bg-amber-600 text-white"
                      : "bg-blue-600 text-white"
                    : "bg-slate-100 hover:bg-slate-200 text-slate-700"
                }`}
              >
                {type.label} ({getTypeCount(type.key)})
              </button>
            ))}
          </div>
          {isAdmin && (
            <BulkSelectControls
              selectionMode={selectionMode}
              selectedCount={selectedCount}
              totalVisibleCount={filteredQuotations.length}
              allVisibleSelected={allVisibleSelected}
              onEnterSelectionMode={enterSelectionMode}
              onExitSelectionMode={exitSelectionMode}
              onToggleAllVisible={toggleAllVisible}
              onDeleteSelected={() => setShowBulkConfirm(true)}
            />
          )}
        </div>
      </div>

      <DataTable
        headers={[
          ...(selectionMode
            ? [
                {
                  key: "select",
                  width: "44px",
                  label: (
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleAllVisible}
                      aria-label="Select all quotations on page"
                      className="w-4 h-4 rounded border-slate-300 text-blue-600 cursor-pointer"
                    />
                  ),
                },
              ]
            : []),
          { key: "qNo", label: "Quotation No", width: "22%" },
          { key: "date", label: "Date", width: "14%" },
          { key: "premises", label: "Premises", width: "28%" },
          { key: "billing", label: "Billing", width: "18%" },
          { key: "status", label: "Status", width: "12%" },
          { key: "actions", label: "Actions", width: "160px" },
        ]}
        loading={loading}
        error={error}
        emptyMessage="No quotations found"
        minWidth="min-w-[1000px]"
        hasActions={true}
      >
        {filteredQuotations.map((quotation) => {
          const isSelected = selectedSet.has(String(quotation._id));
          return (
          <tr
            key={quotation._id}
            onClick={selectionMode ? () => toggleOne(quotation._id) : undefined}
            className={`border-t border-slate-100 hover:bg-slate-50 transition group ${
              selectionMode ? "cursor-pointer" : ""
            } ${isSelected ? "bg-blue-50/60" : ""}`}
          >
            {selectionMode && (
              <td className="p-3.5" onClick={(e) => e.stopPropagation()}>
                <input
                  type="checkbox"
                  checked={isSelected}
                  onChange={() => toggleOne(quotation._id)}
                  aria-label={`Select ${quotation.quotationNumber}`}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600 cursor-pointer"
                />
              </td>
            )}
            <td className="p-3.5 font-semibold text-slate-900">
              <div className="flex items-center gap-2">
                <TooltipCell value={quotation.quotationNumber} maxWidth="max-w-[140px]" />
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                    quotation.quotationType === "ATT"
                      ? "bg-amber-100 text-amber-800"
                      : "bg-blue-100 text-blue-800"
                  }`}
                >
                  {quotation.quotationType || "PC"}
                </span>
              </div>
              <div className="text-xs text-slate-500 font-normal truncate max-w-[180px] mt-0.5">
                {quotation.customer?.fullName ||
                  quotation.customerSnapshot?.fullName ||
                  quotation.customerSnapshot?.companyName ||
                  "-"}
                {!quotation.customer && (
                  <span className="ml-1 text-[10px] bg-amber-50 text-amber-700 border border-amber-200 px-1 py-0.2 rounded font-medium">
                    Manual
                  </span>
                )}
              </div>
            </td>

            <td className="p-3.5 text-slate-700 whitespace-nowrap">
              {formatDate(quotation.quotationDate)}
            </td>

            <td className="p-3.5 text-slate-700">
              <TooltipCell value={quotation.premises} maxWidth="max-w-[200px]" />
            </td>

            <td className="p-3.5 text-slate-700">
              <TooltipCell value={quotation.billingTerm} maxWidth="max-w-[120px]" />
            </td>

            <td className="p-3.5">
              <span
                className={`px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${getStatusClass(
                  quotation.status,
                )}`}
              >
                {quotation.status}
              </span>
            </td>

            <td className="p-3.5 sticky right-0 bg-white group-hover:bg-slate-50 border-l border-slate-100 shadow-[-4px_0px_8px_rgba(0,0,0,0.03)] z-10 w-[160px]">
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => navigate(`/quotations/${quotation._id}`)}
                  className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-700 transition hover:bg-blue-100 hover:border-blue-300 cursor-pointer"
                  title="View Quotation"
                >
                  <HiOutlineEye className="size-3.5 shrink-0" />
                  View
                </button>

                {quotation.customer?._id && (
                  <button
                    type="button"
                    onClick={() =>
                      navigate(
                        `/customers/${quotation.customer._id}?tab=quotations`,
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-cyan-200 bg-cyan-50 px-2 py-1 text-xs font-semibold text-cyan-700 transition hover:bg-cyan-100 hover:border-cyan-300 cursor-pointer"
                    title="View Customer Quotations"
                  >
                    <HiOutlineUser className="size-3.5 shrink-0" />
                  </button>
                )}

                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => handleDelete(quotation._id)}
                    className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 py-1 text-xs font-semibold text-red-600 transition hover:bg-red-100 hover:border-red-300 cursor-pointer"
                    title="Delete Quotation"
                  >
                    <HiOutlineTrash className="size-3.5 shrink-0" />
                  </button>
                )}
              </div>
            </td>
          </tr>
          );
        })}
      </DataTable>

      <CreateQuotationModal
        isOpen={isCreateOpen}
        initialType={createType}
        onClose={() => setIsCreateOpen(false)}
      />

      <BulkDeleteConfirmModal
        isOpen={showBulkConfirm}
        onClose={() => setShowBulkConfirm(false)}
        onConfirm={handleConfirmBulkDelete}
        count={selectedCount}
        entityLabel="quotation"
        entityPlural="quotations"
        isDeleting={isBulkDeleting}
      />
    </div>
  );
}

export default Quotations;
