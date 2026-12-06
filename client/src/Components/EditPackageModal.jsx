import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { useDispatch, useSelector } from "react-redux";
import { updatePackage } from "../slices/packageSlice";
import { fetchCustomers } from "../slices/customerSlice";
import { useScrollLock } from "../hooks/useScrollLock";
import { toast } from "../utils/toast";
import { getErrorMessage } from "../utils/errorHandler";
import { HiOutlineXMark } from "react-icons/hi2";

function EditPackageModal({ pkg, onClose, onUpdated }) {
  useScrollLock(true);
  const dispatch = useDispatch();
  const { customers } = useSelector((state) => state.customer);
  const { actionLoading } = useSelector((state) => state.package);

  const hasLinkedRecords =
    (pkg?.services?.length || 0) > 0 || (pkg?.invoices?.length || 0) > 0;

  const [formData, setFormData] = useState({
    packageName: pkg?.packageName || "",
    customer: pkg?.customer?._id || pkg?.customer || "",
    description: pkg?.description || "",
    totalAmount: pkg?.totalAmount ?? "",
    startDate: pkg?.startDate
      ? new Date(pkg.startDate).toISOString().split("T")[0]
      : "",
    endDate: pkg?.endDate
      ? new Date(pkg.endDate).toISOString().split("T")[0]
      : "",
    status: pkg?.status || "Active",
  });

  const customersCount = customers?.length || 0;

  useEffect(() => {
    if (customersCount === 0) {
      dispatch(fetchCustomers());
    }
  }, [dispatch, customersCount]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (actionLoading) return;

    if (!formData.packageName.trim()) {
      toast.error("Package name is required");
      return;
    }
    if (formData.totalAmount === "" || Number(formData.totalAmount) < 0) {
      toast.error("Please enter a valid non-negative package amount");
      return;
    }
    if (!formData.startDate) {
      toast.error("Start date is required");
      return;
    }
    if (
      formData.endDate &&
      new Date(formData.endDate) < new Date(formData.startDate)
    ) {
      toast.error("End date cannot be earlier than start date");
      return;
    }

    try {
      const payload = {
        packageName: formData.packageName.trim(),
        description: formData.description.trim(),
        totalAmount: Number(formData.totalAmount),
        startDate: formData.startDate,
        endDate: formData.endDate || null,
        status: formData.status,
      };
      if (!hasLinkedRecords && formData.customer) {
        payload.customer = formData.customer;
      }

      const res = await dispatch(
        updatePackage({ id: pkg._id, packageData: payload }),
      ).unwrap();
      toast.success("Package updated successfully");
      if (onUpdated) onUpdated(res.package);
      onClose();
    } catch (error) {
      toast.error(getErrorMessage(error, "Failed to update package"));
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Edit Package ({pkg?.packageReference})
            </h2>
            <p className="text-xs text-slate-500">
              Update package agreement details. Existing services and already-issued invoices remain preserved.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-200/70 cursor-pointer"
          >
            <HiOutlineXMark className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {(pkg?.invoices?.length || 0) > 0 && (
            <div className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-2.5 text-xs text-blue-900">
              Note: This package already has an issued invoice. Changes made here will not mutate historical invoice snapshots.
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Package Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={formData.packageName}
                onChange={(e) =>
                  setFormData((p) => ({ ...p, packageName: e.target.value }))
                }
                className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm"
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Customer
              </label>
              <select
                value={formData.customer}
                disabled={hasLinkedRecords}
                onChange={(e) =>
                  setFormData((p) => ({ ...p, customer: e.target.value }))
                }
                className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm bg-white disabled:bg-slate-100 disabled:text-slate-600"
              >
                {(customers || []).map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.fullName} ({c.phone})
                  </option>
                ))}
              </select>
              {hasLinkedRecords && (
                <p className="text-[11px] text-slate-500 mt-1">
                  Locked because services or invoices are already linked.
                </p>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Package Total Amount (₹) <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                min="0"
                step="any"
                value={formData.totalAmount}
                onChange={(e) =>
                  setFormData((p) => ({ ...p, totalAmount: e.target.value }))
                }
                className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm"
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Status
              </label>
              <select
                value={formData.status}
                onChange={(e) =>
                  setFormData((p) => ({ ...p, status: e.target.value }))
                }
                className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm bg-white"
              >
                <option value="Active">Active</option>
                <option value="Draft">Draft</option>
                <option value="Completed">Completed</option>
                <option value="Cancelled">Cancelled</option>
                <option value="Archived">Archived</option>
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Start Date <span className="text-red-500">*</span>
              </label>
              <input
                type="date"
                value={formData.startDate}
                onChange={(e) =>
                  setFormData((p) => ({ ...p, startDate: e.target.value }))
                }
                className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm"
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                End Date
              </label>
              <input
                type="date"
                value={formData.endDate}
                min={formData.startDate || undefined}
                onChange={(e) =>
                  setFormData((p) => ({ ...p, endDate: e.target.value }))
                }
                className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Description / Remarks
            </label>
            <textarea
              rows="3"
              value={formData.description}
              onChange={(e) =>
                setFormData((p) => ({ ...p, description: e.target.value }))
              }
              className="w-full border border-slate-300 rounded-xl px-3.5 py-2 text-sm"
            />
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 rounded-xl border border-slate-300 text-slate-700 text-sm font-medium hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={actionLoading}
              className="px-6 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-black disabled:opacity-60 cursor-pointer"
            >
              {actionLoading ? "Saving..." : "Save Changes"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

export default EditPackageModal;
