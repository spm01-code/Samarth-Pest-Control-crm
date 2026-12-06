import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { useDispatch, useSelector } from "react-redux";
import { createPackage } from "../slices/packageSlice";
import { fetchCustomers } from "../slices/customerSlice";
import { fetchEmployees } from "../slices/employeeSlice";
import { useScrollLock } from "../hooks/useScrollLock";
import { toast } from "../utils/toast";
import { getErrorMessage } from "../utils/errorHandler";
import { PACKAGE_FREQUENCY_OPTIONS } from "../utils/packageConstants";
import { HiOutlinePlus, HiOutlineTrash, HiOutlineXMark } from "react-icons/hi2";

const createEmptyServiceRow = (defaultDate = "", defaultAddress = "") => ({
  key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  serviceName: "",
  frequency: "quarterly".replace("q", "Q").replace("Quarterly", "Quarterly"), // Quarterly exact match
  serviceDate: defaultDate,
  desc: "",
  amount: "",
  employee: "",
  address: defaultAddress,
});

function CreatePackageModal({ onClose, onCreated, initialCustomer = null }) {
  useScrollLock(true);
  const dispatch = useDispatch();

  const { customers } = useSelector((state) => state.customer);
  const { employees } = useSelector((state) => state.employee);
  const { actionLoading } = useSelector((state) => state.package);

  const [customerSearch, setCustomerSearch] = useState(
    initialCustomer?.fullName || initialCustomer?.companyName || "",
  );
  const [showCustomers, setShowCustomers] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState(initialCustomer);

  const todayIso = new Date().toISOString().split("T")[0];

  const [formData, setFormData] = useState({
    packageName: "",
    customer: initialCustomer?._id || "",
    description: "",
    totalAmount: "",
    startDate: todayIso,
    endDate: "",
    status: "Active",
  });

  const [services, setServices] = useState([
    {
      ...createEmptyServiceRow(todayIso, initialCustomer?.address || ""),
      frequency: "Quarterly",
    },
  ]);

  const customersCount = customers?.length || 0;
  const employeesCount = employees?.length || 0;

  useEffect(() => {
    if (customersCount === 0) {
      dispatch(fetchCustomers());
    }
    if (employeesCount === 0) {
      dispatch(fetchEmployees());
    }
  }, [dispatch, customersCount, employeesCount]);

  const handleSelectCustomer = (cust) => {
    setSelectedCustomer(cust);
    setCustomerSearch(cust.fullName || cust.companyName || "");
    setShowCustomers(false);
    setFormData((prev) => ({
      ...prev,
      customer: cust._id,
    }));
    // Pre-fill empty row addresses with customer's address
    setServices((prev) =>
      prev.map((row) => ({
        ...row,
        address: row.address || cust.address || "",
      })),
    );
  };

  const handleAddServiceRow = () => {
    setServices((prev) => [
      ...prev,
      createEmptyServiceRow(
        formData.startDate || todayIso,
        selectedCustomer?.address || "",
      ),
    ]);
  };

  const handleRemoveServiceRow = (key) => {
    setServices((prev) => prev.filter((row) => row.key !== key));
  };

  const handleServiceFieldChange = (key, field, value) => {
    setServices((prev) =>
      prev.map((row) => (row.key === key ? { ...row, [field]: value } : row)),
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (actionLoading) return;

    if (!formData.packageName.trim()) {
      toast.error("Package name is required");
      return;
    }
    if (!formData.customer) {
      toast.error("Please select an existing customer");
      return;
    }
    if (formData.totalAmount === "" || Number(formData.totalAmount) < 0) {
      toast.error("Please enter a valid non-negative package amount");
      return;
    }
    if (!formData.startDate) {
      toast.error("Package start date is required");
      return;
    }
    if (
      formData.endDate &&
      new Date(formData.endDate) < new Date(formData.startDate)
    ) {
      toast.error("Package end date cannot be earlier than start date");
      return;
    }
    if (formData.status !== "Draft" && services.length === 0) {
      toast.error("Please add at least one service to the package");
      return;
    }

    for (let i = 0; i < services.length; i++) {
      const s = services[i];
      if (!s.serviceName.trim()) {
        toast.error(`Service #${i + 1}: Service name is required`);
        return;
      }
      if (!s.frequency) {
        toast.error(`Service #${i + 1}: Frequency is required`);
        return;
      }
      if (!s.serviceDate) {
        toast.error(`Service #${i + 1}: Initial service date is required`);
        return;
      }
    }

    const payload = {
      packageName: formData.packageName.trim(),
      customer: formData.customer,
      description: formData.description.trim(),
      totalAmount: Number(formData.totalAmount),
      startDate: formData.startDate,
      endDate: formData.endDate || null,
      status: formData.status,
      services: services.map((s) => ({
        serviceName: s.serviceName.trim(),
        frequency: s.frequency,
        serviceDate: s.serviceDate,
        desc: s.desc.trim(),
        amount: s.amount === "" ? null : Number(s.amount),
        employee: s.employee || undefined,
        address: s.address.trim() || selectedCustomer?.address || "",
      })),
    };

    try {
      const res = await dispatch(createPackage(payload)).unwrap();
      toast.success(
        `Package ${res.package?.packageReference || ""} created with ${res.package?.services?.length || 0} service(s)`,
      );
      if (onCreated) onCreated(res.package);
      onClose();
    } catch (error) {
      toast.error(getErrorMessage(error, "Failed to create package"));
    }
  };

  const filteredCustomers = (customers || []).filter((c) => {
    const q = customerSearch.toLowerCase();
    return (
      !q ||
      (c.fullName || "").toLowerCase().includes(q) ||
      (c.companyName || "").toLowerCase().includes(q) ||
      (c.phone || "").includes(q)
    );
  });

  return createPortal(
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              Create Service Package
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Group multiple pest-control frequencies under one commercial agreement. Each entry creates an independent CRM service record.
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

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="overflow-y-auto p-6 space-y-6">
          {/* Basic Package Information */}
          <div className="bg-slate-50/60 border border-slate-200/80 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-800 uppercase tracking-wide">
              Basic Package Information
            </h3>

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
                  placeholder="e.g. Annual Pest Management Package"
                  className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm focus:ring-2 focus:ring-blue-500 outline-none bg-white"
                  required
                />
              </div>

              {/* Customer Search Selector */}
              <div className="relative">
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-sm font-medium text-slate-700">
                    Customer <span className="text-red-500">*</span>
                  </label>
                  {initialCustomer && (
                    <span className="text-[11px] font-semibold bg-cyan-50 text-cyan-800 border border-cyan-200 px-2 py-0.5 rounded-full">
                      Pre-selected Customer
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  value={customerSearch}
                  disabled={Boolean(initialCustomer)}
                  placeholder="Search existing customer by name or phone..."
                  onChange={(e) => {
                    if (initialCustomer) return;
                    setCustomerSearch(e.target.value);
                    setShowCustomers(true);
                    if (selectedCustomer) {
                      setSelectedCustomer(null);
                      setFormData((p) => ({ ...p, customer: "" }));
                    }
                  }}
                  onFocus={() => {
                    if (!initialCustomer) setShowCustomers(true);
                  }}
                  className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm focus:ring-2 focus:ring-blue-500 outline-none bg-white disabled:bg-slate-100 disabled:text-slate-700 disabled:cursor-not-allowed"
                  required
                />
                {selectedCustomer && (
                  <p className="text-xs text-emerald-700 mt-1">
                    Selected: {selectedCustomer.fullName}
                    {selectedCustomer.phone ? ` (${selectedCustomer.phone})` : ""}
                  </p>
                )}

                {!initialCustomer && showCustomers && (
                  <div className="absolute z-40 w-full bg-white border border-slate-200 rounded-xl mt-1 max-h-52 overflow-y-auto shadow-xl">
                    {filteredCustomers.length > 0 ? (
                      filteredCustomers.slice(0, 25).map((cust) => (
                        <button
                          type="button"
                          key={cust._id}
                          onClick={() => handleSelectCustomer(cust)}
                          className="w-full text-left px-4 py-2.5 hover:bg-blue-50 border-b border-slate-100 last:border-0 text-sm cursor-pointer"
                        >
                          <div className="font-medium text-slate-900">
                            {cust.fullName}
                            {cust.companyName ? ` (${cust.companyName})` : ""}
                          </div>
                          <div className="text-xs text-slate-500">
                            {cust.phone} {cust.address ? `• ${cust.address}` : ""}
                          </div>
                        </button>
                      ))
                    ) : (
                      <div className="p-3 text-xs text-slate-500 text-center">
                        No matching existing customers found.
                      </div>
                    )}
                  </div>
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
                  placeholder="e.g. 50000"
                  className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm focus:ring-2 focus:ring-blue-500 outline-none bg-white"
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Package Status
                </label>
                <select
                  value={formData.status}
                  onChange={(e) =>
                    setFormData((p) => ({ ...p, status: e.target.value }))
                  }
                  className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm focus:ring-2 focus:ring-blue-500 outline-none bg-white"
                >
                  <option value="Active">Active</option>
                  <option value="Draft">Draft</option>
                  <option value="Completed">Completed</option>
                  <option value="Cancelled">Cancelled</option>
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
                  className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm focus:ring-2 focus:ring-blue-500 outline-none bg-white"
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  End Date <span className="text-xs text-slate-400">(Optional)</span>
                </label>
                <input
                  type="date"
                  value={formData.endDate}
                  min={formData.startDate || undefined}
                  onChange={(e) =>
                    setFormData((p) => ({ ...p, endDate: e.target.value }))
                  }
                  className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm focus:ring-2 focus:ring-blue-500 outline-none bg-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Package Description / Remarks
              </label>
              <textarea
                rows="2"
                value={formData.description}
                onChange={(e) =>
                  setFormData((p) => ({ ...p, description: e.target.value }))
                }
                placeholder="Commercial terms, scope overview, or remarks..."
                className="w-full border border-slate-300 rounded-xl px-3.5 py-2 text-sm focus:ring-2 focus:ring-blue-500 outline-none bg-white"
              />
            </div>
          </div>

          {/* Services Included Section */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-800 uppercase tracking-wide">
                  Included Services ({services.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Leave individual service amount empty unless separately billed — the package commercial value above stays independent.
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddServiceRow}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 cursor-pointer shrink-0"
              >
                <HiOutlinePlus className="w-4 h-4" />
                Add Service
              </button>
            </div>

            {services.length === 0 ? (
              <div className="border border-dashed border-slate-300 rounded-xl p-6 text-center text-sm text-slate-500">
                No services added yet. Click &quot;Add Service&quot; above (required for non-Draft packages).
              </div>
            ) : (
              <div className="space-y-3">
                {services.map((row, idx) => (
                  <div
                    key={row.key}
                    className="border border-slate-200 rounded-xl p-4 bg-white shadow-2xs space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-md">
                        Service #{idx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveServiceRow(row.key)}
                        className="text-xs text-red-600 hover:text-red-700 font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <HiOutlineTrash className="w-4 h-4" />
                        Remove
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Service Name <span className="text-red-500">*</span>
                        </label>
                        <input
                          type="text"
                          value={row.serviceName}
                          onChange={(e) =>
                            handleServiceFieldChange(
                              row.key,
                              "serviceName",
                              e.target.value,
                            )
                          }
                          placeholder="e.g. General Pest Control"
                          className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                          required
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Frequency <span className="text-red-500">*</span>
                        </label>
                        <select
                          value={row.frequency}
                          onChange={(e) =>
                            handleServiceFieldChange(
                              row.key,
                              "frequency",
                              e.target.value,
                            )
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
                          Initial Service Date <span className="text-red-500">*</span>
                        </label>
                        <input
                          type="date"
                          value={row.serviceDate}
                          onChange={(e) =>
                            handleServiceFieldChange(
                              row.key,
                              "serviceDate",
                              e.target.value,
                            )
                          }
                          className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                          required
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Separate Amount (₹) <span className="text-slate-400">(Optional)</span>
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={row.amount}
                          onChange={(e) =>
                            handleServiceFieldChange(
                              row.key,
                              "amount",
                              e.target.value,
                            )
                          }
                          placeholder="Leave blank if covered by package"
                          className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Assign Technician <span className="text-slate-400">(Optional)</span>
                        </label>
                        <select
                          value={row.employee}
                          onChange={(e) =>
                            handleServiceFieldChange(
                              row.key,
                              "employee",
                              e.target.value,
                            )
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
                            handleServiceFieldChange(
                              row.key,
                              "address",
                              e.target.value,
                            )
                          }
                          placeholder="Defaults to customer address"
                          className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                        />
                      </div>
                    </div>

                    {row.frequency !== "one-time" ? (
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Service Description
                        </label>
                        <input
                          type="text"
                          value={row.desc}
                          onChange={(e) =>
                            handleServiceFieldChange(
                              row.key,
                              "desc",
                              e.target.value,
                            )
                          }
                          placeholder="Treatment scope or notes for this service..."
                          className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                        />
                      </div>
                    ) : (
                      <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
                        One Time Job numbers (Job No/...) are generated automatically on creation using the standard CRM sequence.
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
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
              {actionLoading ? "Creating Package..." : "Create Package"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

export default CreatePackageModal;
