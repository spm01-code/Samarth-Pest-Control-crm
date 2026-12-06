import { useEffect, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useParams, useNavigate } from "react-router-dom";
import {
  fetchPackageById,
  removeServiceFromPackage,
  deletePackage,
  clearCurrentPackage,
} from "../slices/packageSlice";
import EditPackageModal from "../Components/EditPackageModal";
import AddPackageServicesModal from "../Components/AddPackageServicesModal";
import GeneratePackageInvoiceModal from "../Components/GeneratePackageInvoiceModal";
import usePermission from "../hooks/usePermission";
import { formatDateOnly as formatDate, formatTimestamp } from "../utils/dateUtils";
import { isOneTimeJobService, getEffectiveNextServiceDate } from "../utils/serviceDateCalculator";
import { toast } from "../utils/toast";
import { getErrorMessage } from "../utils/errorHandler";
import { FaArrowLeft } from "react-icons/fa";
import {
  HiOutlineArchiveBox,
  HiOutlinePlus,
  HiOutlineDocumentText,
  HiOutlinePencilSquare,
  HiOutlineTrash,
  HiOutlineArrowTopRightOnSquare,
  HiOutlineLinkSlash,
} from "react-icons/hi2";

const pkgStatusColors = {
  Active: "bg-emerald-50 text-emerald-700 border-emerald-200",
  Draft: "bg-slate-100 text-slate-700 border-slate-300",
  Completed: "bg-blue-50 text-blue-700 border-blue-200",
  Cancelled: "bg-red-50 text-red-700 border-red-200",
  Archived: "bg-amber-50 text-amber-800 border-amber-200",
};

const serviceStatusColors = {
  pending: "bg-amber-100 text-amber-800",
  active: "bg-emerald-100 text-emerald-800",
  due: "bg-orange-100 text-orange-800",
  expired: "bg-red-100 text-red-800",
  completed: "bg-blue-100 text-blue-800",
  cancelled: "bg-slate-200 text-slate-700",
};

function PackageDetails() {
  const { id } = useParams();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { isAdmin } = usePermission();

  const { currentPackage: pkg, detailLoading, error, actionLoading } =
    useSelector((state) => state.package);

  const [showEditModal, setShowEditModal] = useState(false);
  const [showAddServicesModal, setShowAddServicesModal] = useState(false);
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [serviceToDetach, setServiceToDetach] = useState(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  useEffect(() => {
    if (id) {
      dispatch(fetchPackageById(id));
    }
    return () => {
      dispatch(clearCurrentPackage());
    };
  }, [dispatch, id]);

  if (detailLoading && !pkg) {
    return (
      <div className="min-h-screen bg-[#f5f7fb] p-8 flex items-center justify-center text-slate-600">
        Loading package details...
      </div>
    );
  }

  if (error && !pkg) {
    return (
      <div className="min-h-screen bg-[#f5f7fb] p-8 space-y-4">
        <button
          onClick={() => navigate("/packages")}
          className="bg-white px-4 py-2 rounded-lg shadow cursor-pointer inline-flex items-center gap-2 text-sm"
        >
          <FaArrowLeft /> Back to Packages
        </button>
        <div className="bg-red-50 border border-red-200 text-red-700 p-4 rounded-xl">
          {error}
        </div>
      </div>
    );
  }

  if (!pkg) return null;

  const activeInvoices = (pkg.invoices || []).filter(
    (inv) => inv.status !== "Cancelled",
  );
  const primaryInvoice = activeInvoices[0] || null;
  const servicesList = Array.isArray(pkg.services) ? pkg.services : [];
  const isHardDeletable =
    pkg.status === "Draft" &&
    servicesList.length === 0 &&
    (pkg.invoices?.length || 0) === 0;

  const handleConfirmDetachService = async () => {
    if (!serviceToDetach || actionLoading) return;
    try {
      await dispatch(
        removeServiceFromPackage({
          id: pkg._id,
          serviceId: serviceToDetach._id,
        }),
      ).unwrap();
      toast.success(
        "Service removed from package. Underlying CRM service record was preserved.",
      );
      setServiceToDetach(null);
    } catch (err) {
      toast.error(getErrorMessage(err, "Failed to remove service from package"));
    }
  };

  const handleConfirmDeletePackage = async () => {
    try {
      const res = await dispatch(deletePackage(pkg._id)).unwrap();
      toast.success(res.message || "Package updated");
      setShowDeleteConfirm(false);
      if (res.mode === "deleted") {
        navigate("/packages");
      } else {
        dispatch(fetchPackageById(pkg._id));
      }
    } catch (err) {
      toast.error(getErrorMessage(err, "Failed to delete/archive package"));
    }
  };

  return (
    <div className="min-h-screen bg-[#f5f7fb] p-4 sm:p-6 lg:p-8 space-y-6">
      {/* Back */}
      <button
        type="button"
        onClick={() => navigate("/packages")}
        className="bg-white px-4 py-2 rounded-lg shadow cursor-pointer hover:bg-slate-100 inline-flex items-center gap-2 text-sm font-medium"
      >
        <FaArrowLeft /> Back to Packages
      </button>

      {pkg.isArchived && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl px-5 py-3 text-sm text-amber-900 flex items-center justify-between">
          <span>
            <strong>Archived Package:</strong> This package has been archived. Linked CRM services and historical invoices remain safely preserved.
          </span>
          {pkg.archivedAt && (
            <span className="text-xs font-mono">
              Archived: {formatDate(pkg.archivedAt)}
            </span>
          )}
        </div>
      )}

      {/* Main Header Card */}
      <div className="bg-white rounded-3xl shadow-sm p-6 sm:p-8">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">
                <HiOutlineArchiveBox className="w-4 h-4" />
                {pkg.packageReference}
              </span>
              <span
                className={`px-3 py-1 rounded-full text-xs font-semibold border ${
                  pkgStatusColors[pkg.status] || "bg-slate-100 text-slate-700"
                }`}
              >
                {pkg.status}
              </span>
            </div>

            <h1 className="text-3xl font-bold text-slate-900">
              {pkg.packageName}
            </h1>

            <div className="text-sm text-slate-500 flex flex-wrap items-center gap-3">
              <span>Created: {formatTimestamp(pkg.createdAt)}</span>
              {pkg.customer && (
                <button
                  type="button"
                  onClick={() => navigate(`/customers/${pkg.customer._id || pkg.customer}`)}
                  className="text-blue-600 hover:underline font-medium inline-flex items-center gap-1 cursor-pointer"
                >
                  Customer: {pkg.customer.fullName || pkg.customerName}
                  <HiOutlineArrowTopRightOnSquare className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {primaryInvoice ? (
              <button
                type="button"
                onClick={() => navigate(`/invoices/${primaryInvoice._id}`)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-sm font-semibold hover:bg-emerald-100 cursor-pointer"
              >
                <HiOutlineDocumentText className="w-4 h-4" />
                View Invoice ({primaryInvoice.invoiceNumber})
              </button>
            ) : (
              !pkg.isArchived &&
              pkg.status !== "Cancelled" && (
                <button
                  type="button"
                  onClick={() => setShowInvoiceModal(true)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 cursor-pointer"
                >
                  <HiOutlineDocumentText className="w-4 h-4" />
                  Generate Package Invoice
                </button>
              )
            )}

            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => setShowEditModal(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 cursor-pointer"
                >
                  <HiOutlinePencilSquare className="w-4 h-4" />
                  Edit Package
                </button>

                {!pkg.isArchived && (
                  <button
                    type="button"
                    onClick={() => setShowDeleteConfirm(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-red-600 text-white text-sm font-semibold hover:bg-red-700 cursor-pointer"
                  >
                    <HiOutlineTrash className="w-4 h-4" />
                    {isHardDeletable ? "Delete" : "Archive"}
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {pkg.description && (
          <div className="mt-5 pt-4 border-t border-slate-100">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400 mb-1">
              Description / Commercial Terms
            </p>
            <p className="text-sm text-slate-700 whitespace-pre-line">
              {pkg.description}
            </p>
          </div>
        )}
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase text-slate-400">
            Package Commercial Value
          </p>
          <p className="text-2xl font-bold text-slate-900 mt-2">
            ₹{Number(pkg.totalAmount || 0).toLocaleString()}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Consolidated package price
          </p>
        </div>

        <div className="bg-white rounded-2xl p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase text-slate-400">
            Included CRM Services
          </p>
          <p className="text-2xl font-bold text-indigo-700 mt-2">
            {servicesList.length}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Active linked services
          </p>
        </div>

        <div className="bg-white rounded-2xl p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase text-slate-400">
            Package Period
          </p>
          <p className="text-base font-bold text-slate-900 mt-2">
            {formatDate(pkg.startDate)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            End Date: {pkg.endDate ? formatDate(pkg.endDate) : "Open / Ongoing"}
          </p>
        </div>

        <div className="bg-white rounded-2xl p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase text-slate-400">
            Customer Contact
          </p>
          <p className="text-base font-bold text-slate-900 mt-2 truncate">
            {pkg.customer?.fullName || pkg.customerName}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {pkg.customer?.phone || pkg.customerPhone || "-"}
          </p>
        </div>
      </div>

      {/* Included Services Table */}
      <div className="bg-white rounded-2xl shadow-sm p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              Included CRM Services
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Each service below is a full CRM Service record with independent scheduling, after-service logs, payments, and alerts.
            </p>
          </div>

          {isAdmin && !pkg.isArchived && pkg.status !== "Cancelled" && (
            <button
              type="button"
              onClick={() => setShowAddServicesModal(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-black cursor-pointer shrink-0"
            >
              <HiOutlinePlus className="w-4 h-4" />
              Add Service to Package
            </button>
          )}
        </div>

        {servicesList.length === 0 ? (
          <div className="border border-dashed border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
            No services are currently linked to this package.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs uppercase text-slate-500">
                  <th className="py-3 px-3">Service Name</th>
                  <th className="py-3 px-3">Frequency</th>
                  <th className="py-3 px-3">Initial Date</th>
                  <th className="py-3 px-3">Next Due</th>
                  <th className="py-3 px-3">Separate Amount</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {servicesList.map((srv) => {
                  const isOtj = isOneTimeJobService(srv);
                  const nextDue = isOtj
                    ? null
                    : getEffectiveNextServiceDate(srv);
                  const hasSeparateAmount =
                    srv.totalAmount !== null && srv.totalAmount !== undefined;

                  return (
                    <tr
                      key={srv._id}
                      onClick={() => navigate(`/services/${srv._id}`)}
                      className="border-b border-slate-100 hover:bg-slate-50 cursor-pointer"
                    >
                      <td className="py-3.5 px-3 font-semibold text-slate-900">
                        <div className="flex flex-col items-start gap-1">
                          <span>{srv.serviceName}</span>
                          {isOtj && srv.jobNo && (
                            <span className="font-mono text-[11px] bg-blue-50 text-blue-800 border border-blue-200 px-2 py-0.5 rounded">
                              {srv.jobNo}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3.5 px-3 capitalize text-slate-700">
                        {srv.frequency}
                      </td>

                      <td className="py-3.5 px-3 text-slate-600 whitespace-nowrap">
                        {formatDate(srv.serviceDate)}
                      </td>

                      <td className="py-3.5 px-3 text-slate-600 whitespace-nowrap">
                        {isOtj ? (
                          <span className="text-xs text-slate-400">One-Time</span>
                        ) : nextDue ? (
                          formatDate(nextDue)
                        ) : (
                          "-"
                        )}
                      </td>

                      <td className="py-3.5 px-3 whitespace-nowrap">
                        {hasSeparateAmount ? (
                          <span className="font-semibold text-slate-900">
                            ₹{Number(srv.totalAmount).toLocaleString()}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400 italic">
                            Included in Package
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-3">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-xs font-semibold capitalize ${
                            serviceStatusColors[srv.status] ||
                            "bg-slate-100 text-slate-700"
                          }`}
                        >
                          {srv.status}
                        </span>
                      </td>

                      <td
                        className="py-3.5 px-3 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => navigate(`/services/${srv._id}`)}
                            className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 text-xs font-medium cursor-pointer"
                          >
                            View
                          </button>
                          {isAdmin && !pkg.isArchived && (
                            <button
                              type="button"
                              title="Remove from Package (preserves CRM service record)"
                              onClick={() => setServiceToDetach(srv)}
                              className="p-1.5 rounded-lg text-amber-700 hover:bg-amber-50 cursor-pointer"
                            >
                              <HiOutlineLinkSlash className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Package Invoices Section */}
      <div className="bg-white rounded-2xl shadow-sm p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              Package Invoices
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Consolidated billing records for this package (snapshots remain immutable even if package is edited later).
            </p>
          </div>
        </div>

        {(pkg.invoices || []).length === 0 ? (
          <div className="border border-dashed border-slate-200 rounded-xl p-6 text-center text-sm text-slate-500">
            No consolidated invoice has been generated for this package yet.
          </div>
        ) : (
          <div className="space-y-2.5">
            {pkg.invoices.map((inv) => (
              <div
                key={inv._id}
                onClick={() => navigate(`/invoices/${inv._id}`)}
                className="border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50 cursor-pointer"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-slate-900">
                      {inv.invoiceNumber}
                    </span>
                    <span className="text-xs px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-semibold">
                      {inv.invoiceType === "NON_GST" ? "Without GST" : "GST"}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    Issued: {formatDate(inv.invoiceDate)}
                  </p>
                </div>

                <div className="flex items-center gap-4">
                  <div className="text-right">
                    <p className="text-sm font-bold text-slate-900">
                      ₹{Number(inv.totalAmount || 0).toLocaleString()}
                    </p>
                    <p className="text-xs text-slate-500">
                      {inv.paymentStatus}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigate(`/invoices/${inv._id}`);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-black cursor-pointer"
                  >
                    Open Invoice
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Modals */}
      {showEditModal && (
        <EditPackageModal
          pkg={pkg}
          onClose={() => setShowEditModal(false)}
          onUpdated={() => dispatch(fetchPackageById(pkg._id))}
        />
      )}

      {showAddServicesModal && (
        <AddPackageServicesModal
          pkg={pkg}
          onClose={() => setShowAddServicesModal(false)}
        />
      )}

      {showInvoiceModal && (
        <GeneratePackageInvoiceModal
          pkg={pkg}
          onClose={() => setShowInvoiceModal(false)}
        />
      )}

      {/* Detach Service Confirmation */}
      {serviceToDetach && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-lg font-bold text-slate-900">
              Remove Service from Package?
            </h3>
            <p className="text-sm text-slate-600">
              Removing <strong>{serviceToDetach.serviceName}</strong> from{" "}
              <strong>{pkg.packageName}</strong> only unlinks it from the package.
              The CRM service record, upcoming dates, job number, and payment history remain safely preserved in Services.
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setServiceToDetach(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 text-sm font-medium hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionLoading}
                onClick={handleConfirmDetachService}
                className="px-5 py-2 rounded-xl bg-amber-600 text-white text-sm font-semibold hover:bg-amber-700 disabled:opacity-60 cursor-pointer"
              >
                {actionLoading ? "Removing..." : "Remove from Package"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete/Archive Package Confirmation */}
      {showDeleteConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-lg font-bold text-slate-900">
              {isHardDeletable ? "Delete Draft Package?" : "Archive Package?"}
            </h3>
            <p className="text-sm text-slate-600">
              {isHardDeletable
                ? "This empty Draft package will be permanently deleted."
                : "Archiving hides this package from active views while preserving all linked CRM services, payments, and historical invoices."}
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 text-sm font-medium hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionLoading}
                onClick={handleConfirmDeletePackage}
                className="px-5 py-2 rounded-xl bg-red-600 text-white text-sm font-semibold hover:bg-red-700 disabled:opacity-60 cursor-pointer"
              >
                {isHardDeletable ? "Delete Permanently" : "Archive Package"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default PackageDetails;
