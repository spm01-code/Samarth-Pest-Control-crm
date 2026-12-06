import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { useDispatch, useSelector } from "react-redux";
import { addServicesToPackage } from "../slices/packageSlice";
import { fetchEmployees } from "../slices/employeeSlice";
import { PACKAGE_FREQUENCY_OPTIONS } from "../utils/packageConstants";
import { useScrollLock } from "../hooks/useScrollLock";
import { toast } from "../utils/toast";
import { getErrorMessage } from "../utils/errorHandler";
import { HiOutlinePlus, HiOutlineTrash, HiOutlineXMark } from "react-icons/hi2";

const makeRow = (defaultDate = "", defaultAddress = "") => ({
  key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  serviceName: "",
  frequency: "Quarterly",
  serviceDate: defaultDate,
  desc: "",
  amount: "",
  employee: "",
  address: defaultAddress,
});

function AddPackageServicesModal({ pkg, onClose }) {
  useScrollLock(true);
  const dispatch = useDispatch();
  const { employees } = useSelector((state) => state.employee);
  const { actionLoading } = useSelector((state) => state.package);

  const defaultDate = new Date().toISOString().split("T")[0];
  const defaultAddress =
    pkg?.customer?.address || pkg?.customerSnapshot?.address || "";

  const [services, setServices] = useState([
    makeRow(defaultDate, defaultAddress),
  ]);

  const employeesCount = employees?.length || 0;

  useEffect(() => {
    if (employeesCount === 0) {
      dispatch(fetchEmployees());
    }
  }, [dispatch, employeesCount]);

  const handleField = (key, field, val) => {
    setServices((prev) =>
      prev.map((row) => (row.key === key ? { ...row, [field]: val } : row)),
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (actionLoading) return;

    for (let i = 0; i < services.length; i++) {
      const s = services[i];
      if (!s.serviceName.trim()) {
        toast.error(`Service #${i + 1}: Service name is required`);
        return;
      }
      if (!s.serviceDate) {
        toast.error(`Service #${i + 1}: Service date is required`);
        return;
      }
    }

    try {
      const payload = services.map((s) => ({
        serviceName: s.serviceName.trim(),
        frequency: s.frequency,
        serviceDate: s.serviceDate,
        desc: s.desc.trim(),
        amount: s.amount === "" ? null : Number(s.amount),
        employee: s.employee || undefined,
        address: s.address.trim() || defaultAddress,
      }));

      await dispatch(
        addServicesToPackage({ id: pkg._id, services: payload }),
      ).unwrap();
      toast.success(`${payload.length} service(s) added to package`);
      onClose();
    } catch (error) {
      toast.error(getErrorMessage(error, "Failed to add services"));
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Add Services to Package ({pkg?.packageReference})
            </h2>
            <p className="text-xs text-slate-500">
              Each entry creates an independent CRM service linked to {pkg?.packageName}.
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

        <form onSubmit={handleSubmit} className="overflow-y-auto p-6 space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() =>
                setServices((p) => [...p, makeRow(defaultDate, defaultAddress)])
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 cursor-pointer"
            >
              <HiOutlinePlus className="w-4 h-4" />
              Add Another Row
            </button>
          </div>

          <div className="space-y-3">
            {services.map((row, idx) => (
              <div
                key={row.key}
                className="border border-slate-200 rounded-xl p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-indigo-700 bg-indigo-50 px-2.5 py-0.5 rounded">
                    New Service #{idx + 1}
                  </span>
                  {services.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setServices((p) => p.filter((r) => r.key !== row.key))
                      }
                      className="text-xs text-red-600 hover:text-red-700 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <HiOutlineTrash className="w-4 h-4" />
                      Remove
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Service Name *
                    </label>
                    <input
                      type="text"
                      value={row.serviceName}
                      onChange={(e) =>
                        handleField(row.key, "serviceName", e.target.value)
                      }
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Frequency *
                    </label>
                    <select
                      value={row.frequency}
                      onChange={(e) =>
                        handleField(row.key, "frequency", e.target.value)
                      }
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                    >
                      {PACKAGE_FREQUENCY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Initial Date *
                    </label>
                    <input
                      type="date"
                      value={row.serviceDate}
                      onChange={(e) =>
                        handleField(row.key, "serviceDate", e.target.value)
                      }
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Separate Amount (Optional)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={row.amount}
                      onChange={(e) =>
                        handleField(row.key, "amount", e.target.value)
                      }
                      placeholder="Leave empty if included"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Assign Technician
                    </label>
                    <select
                      value={row.employee}
                      onChange={(e) =>
                        handleField(row.key, "employee", e.target.value)
                      }
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                    >
                      <option value="">Unassigned</option>
                      {(employees || []).map((emp) => (
                        <option key={emp._id} value={emp._id}>
                          {emp.fullName}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Site Address
                    </label>
                    <input
                      type="text"
                      value={row.address}
                      onChange={(e) =>
                        handleField(row.key, "address", e.target.value)
                      }
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                </div>
              </div>
            ))}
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
              className="px-6 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-60 cursor-pointer"
            >
              {actionLoading ? "Adding..." : "Add Services"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

export default AddPackageServicesModal;
