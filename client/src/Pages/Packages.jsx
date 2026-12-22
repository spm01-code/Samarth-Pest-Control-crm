import { useEffect, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import { fetchPackages, deletePackage, setPackageSortOrder } from "../slices/packageSlice";
import CreatePackageModal from "../Components/CreatePackageModal";
import EditPackageModal from "../Components/EditPackageModal";
import DataTable from "../Components/DataTable";
import TooltipCell from "../Components/TooltipCell";
import SortOrderSelect from "../Components/SortOrderSelect";
import usePermission from "../hooks/usePermission";
import { formatDateOnly as formatDate } from "../utils/dateUtils";
import { toast } from "../utils/toast";
import { getErrorMessage } from "../utils/errorHandler";
import { FaPlus, FaSearch } from "react-icons/fa";
import {
  HiOutlineEye,
  HiOutlinePencilSquare,
  HiOutlineTrash,
  HiOutlineArchiveBox,
} from "react-icons/hi2";

const statusBadgeMap = {
  Active: "bg-emerald-50 text-emerald-700 border-emerald-200",
  Draft: "bg-slate-100 text-slate-700 border-slate-300",
  Completed: "bg-blue-50 text-blue-700 border-blue-200",
  Cancelled: "bg-red-50 text-red-700 border-red-200",
  Archived: "bg-amber-50 text-amber-800 border-amber-200",
};

function Packages() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { isAdmin } = usePermission();

  const { list: packages, pagination, sortOrder = "newest", loading, error } = useSelector(
    (state) => state.package,
  );

  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [page, setPage] = useState(1);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingPackage, setEditingPackage] = useState(null);
  const [packageToDelete, setPackageToDelete] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const loadPackages = (overridePage = page, overrideSortOrder = sortOrder) => {
    dispatch(
      fetchPackages({
        search: searchTerm.trim(),
        status: statusFilter,
        includeArchived:
          statusFilter === "Archived" ? "true" : String(includeArchived),
        page: overridePage,
        limit: 25,
        sortOrder: overrideSortOrder,
      }),
    );
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      loadPackages(page, sortOrder);
    }, 200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchTerm, statusFilter, includeArchived, page, sortOrder]);

  const handleConfirmDelete = async () => {
    if (!packageToDelete || isDeleting) return;
    try {
      setIsDeleting(true);
      const res = await dispatch(deletePackage(packageToDelete._id)).unwrap();
      toast.success(
        res.message ||
          (res.mode === "deleted"
            ? "Draft package deleted permanently"
            : "Package archived safely"),
      );
      setPackageToDelete(null);
      loadPackages(page);
    } catch (err) {
      toast.error(getErrorMessage(err, "Failed to remove package"));
    } finally {
      setIsDeleting(false);
    }
  };

  const canHardDelete = (pkg) =>
    pkg &&
    pkg.status === "Draft" &&
    (!pkg.services || pkg.services.length === 0) &&
    (!pkg.invoices || pkg.invoices.length === 0);

  return (
    <div className="min-h-screen bg-[#f5f7fb] p-4 sm:p-6 lg:p-8 space-y-6">
      {/* Header */}
      <div className="bg-white rounded-3xl shadow-sm border border-slate-100 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-indigo-50 text-indigo-700 flex items-center justify-center shrink-0">
            <HiOutlineArchiveBox className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Packages</h1>
            <p className="text-sm text-slate-500 mt-0.5">
              Commercial service bundles grouping independent recurring and one-time CRM services.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowCreateModal(true)}
          className="inline-flex items-center justify-center gap-2 bg-slate-900 text-white px-5 py-2.5 rounded-xl font-semibold text-sm hover:bg-black transition shadow-xs cursor-pointer"
        >
          <FaPlus className="w-3.5 h-3.5" />
          Create Package
        </button>
      </div>

      {/* Filters & Search */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-100 p-4 space-y-4">
        <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
          <div className="relative flex-1 max-w-md">
            <FaSearch className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-sm" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setPage(1);
              }}
              placeholder="Search by package name, ref (SPM/PKG/...), customer or phone..."
              className="w-full pl-10 pr-4 py-2.5 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between md:justify-end gap-4">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(e) => {
                  setIncludeArchived(e.target.checked);
                  setPage(1);
                }}
                className="w-4 h-4 rounded border-slate-300 text-blue-600"
              />
              Show Archived Packages
            </label>
            <SortOrderSelect
              id="packages-sort-order"
              value={sortOrder}
              onChange={(nextOrder) => {
                if (nextOrder === sortOrder) return;
                dispatch(setPackageSortOrder(nextOrder));
                setPage(1);
              }}
            />
          </div>
        </div>

        {/* Status Chips */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider mr-1">
            Status:
          </span>
          {["ALL", "Active", "Draft", "Completed", "Cancelled", "Archived"].map(
            (st) => {
              const active = statusFilter === st;
              return (
                <button
                  type="button"
                  key={st}
                  onClick={() => {
                    setStatusFilter(st);
                    setPage(1);
                  }}
                  className={`whitespace-nowrap px-3.5 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                    active
                      ? "bg-blue-600 text-white shadow-xs"
                      : "bg-slate-100 hover:bg-slate-200 text-slate-600"
                  }`}
                >
                  {st === "ALL" ? "All Statuses" : st}
                </button>
              );
            },
          )}
        </div>
      </div>

      {/* Packages Table */}
      <DataTable
        headers={[
          { key: "ref", label: "Package Ref", width: "13%" },
          { key: "name", label: "Package Name", width: "18%" },
          { key: "customer", label: "Customer", width: "15%" },
          { key: "phone", label: "Contact", width: "11%" },
          { key: "servicesCount", label: "Services", width: "11%" },
          { key: "amount", label: "Package Amount", width: "12%" },
          { key: "status", label: "Status", width: "9%" },
          { key: "createdAt", label: "Created", width: "10%" },
          { key: "actions", label: "Actions", width: "11%" },
        ]}
        loading={loading}
        error={error}
        emptyMessage="No Packages Found"
        minWidth="min-w-[1050px]"
      >
        {(packages || []).map((pkg) => {
          const customerName =
            pkg.customer?.fullName ||
            pkg.customerName ||
            pkg.customerSnapshot?.name ||
            "-";
          const customerPhone =
            pkg.customer?.phone ||
            pkg.customerPhone ||
            pkg.customerSnapshot?.phoneNo ||
            "-";
          const serviceCount = Array.isArray(pkg.services)
            ? pkg.services.length
            : 0;

          return (
            <tr
              key={pkg._id}
              onClick={() => navigate(`/packages/${pkg._id}`)}
              className="border-t border-slate-100 hover:bg-slate-50/80 cursor-pointer transition"
            >
              <td className="p-3.5">
                <span className="font-mono text-xs font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 px-2.5 py-1 rounded-md">
                  {pkg.packageReference || "-"}
                </span>
              </td>

              <td className="p-3.5 font-semibold text-slate-900">
                <TooltipCell value={pkg.packageName} maxWidth="max-w-[200px]" />
              </td>

              <td className="p-3.5 text-slate-700">
                <TooltipCell value={customerName} maxWidth="max-w-[170px]" />
              </td>

              <td className="p-3.5 text-slate-600 whitespace-nowrap text-sm">
                {customerPhone}
              </td>

              <td className="p-3.5">
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                  {serviceCount} {serviceCount === 1 ? "Service" : "Services"}
                </span>
              </td>

              <td className="p-3.5 font-bold text-slate-900 whitespace-nowrap">
                ₹{Number(pkg.totalAmount || 0).toLocaleString()}
              </td>

              <td className="p-3.5">
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
                    statusBadgeMap[pkg.status] ||
                    "bg-slate-100 text-slate-700 border-slate-300"
                  }`}
                >
                  {pkg.status}
                </span>
              </td>

              <td className="p-3.5 text-slate-600 text-xs whitespace-nowrap">
                {formatDate(pkg.createdAt)}
              </td>

              <td
                className="p-3.5"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    title="View Package"
                    onClick={() => navigate(`/packages/${pkg._id}`)}
                    className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 cursor-pointer"
                  >
                    <HiOutlineEye className="w-4 h-4" />
                  </button>

                  {isAdmin && (
                    <>
                      <button
                        type="button"
                        title="Edit Package"
                        onClick={() => setEditingPackage(pkg)}
                        className="p-1.5 rounded-lg text-blue-600 hover:bg-blue-50 cursor-pointer"
                      >
                        <HiOutlinePencilSquare className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        title={
                          canHardDelete(pkg)
                            ? "Delete Draft Package"
                            : "Archive Package"
                        }
                        onClick={() => setPackageToDelete(pkg)}
                        className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                      >
                        <HiOutlineTrash className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              </td>
            </tr>
          );
        })}
      </DataTable>

      {/* Pagination */}
      {pagination?.totalPages > 1 && (
        <div className="flex items-center justify-between bg-white rounded-xl px-4 py-3 border border-slate-100 shadow-2xs text-sm">
          <span className="text-slate-600">
            Page {pagination.page} of {pagination.totalPages} ({pagination.total} total)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pagination.page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 rounded-lg border border-slate-200 disabled:opacity-50 hover:bg-slate-50 cursor-pointer"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={pagination.page >= pagination.totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="px-3 py-1.5 rounded-lg border border-slate-200 disabled:opacity-50 hover:bg-slate-50 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* Modals */}
      {showCreateModal && (
        <CreatePackageModal
          onClose={() => setShowCreateModal(false)}
          onCreated={() => loadPackages(1)}
        />
      )}

      {editingPackage && (
        <EditPackageModal
          pkg={editingPackage}
          onClose={() => setEditingPackage(null)}
          onUpdated={() => loadPackages(page)}
        />
      )}

      {packageToDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-lg font-bold text-slate-900">
              {canHardDelete(packageToDelete)
                ? "Delete Draft Package?"
                : "Archive Package?"}
            </h3>
            <p className="text-sm text-slate-600">
              {canHardDelete(packageToDelete)
                ? `This empty Draft package (${packageToDelete.packageReference}) has no linked services or invoices and will be permanently deleted.`
                : `Archiving ${packageToDelete.packageName} (${packageToDelete.packageReference}) hides it from active packages while safely preserving all linked CRM services, job numbers, payments, and invoices.`}
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setPackageToDelete(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 text-sm font-medium hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="px-5 py-2 rounded-xl bg-red-600 text-white text-sm font-semibold hover:bg-red-700 disabled:opacity-60 cursor-pointer"
              >
                {isDeleting
                  ? "Processing..."
                  : canHardDelete(packageToDelete)
                  ? "Delete Permanently"
                  : "Archive Package"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default Packages;
