import { useEffect, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { fetchServices, bulkDeleteServices } from "../slices/serviceSlice";
import { useNavigate, useLocation } from "react-router-dom";
import CreateServiceModal from "../Components/CreateServiceModel";
import { fetchCustomers } from "../slices/customerSlice";
import { fetchEmployees } from "../slices/employeeSlice";
import { FaPlus, FaSearch } from "react-icons/fa";
import {
  isMultiDateFrequency,
  calculateServiceDates,
  normalizeFrequency,
  isOneTimeJobService,
  getEffectiveNextServiceDate,
} from "../utils/serviceDateCalculator";
import TooltipCell from "../Components/TooltipCell";
import DataTable from "../Components/DataTable";
import SortOrderSelect from "../Components/SortOrderSelect";
import { formatDateOnly as formatDate } from "../utils/dateUtils";
import usePermission from "../hooks/usePermission";
import { formatPaymentBasis } from "../utils/paymentBasis";
import useBulkSelection from "../hooks/useBulkSelection";
import {
  BulkSelectControls,
  BulkDeleteConfirmModal,
} from "../Components/BulkActionBar";
import { notifyBulkDeleteResult } from "../utils/bulkDeleteToast";
import { toast } from "../utils/toast";
import { getErrorMessage } from "../utils/errorHandler";

function Services({ isOneTimePage = false }) {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();

  const isOneTimeView = isOneTimePage || location.pathname === "/one-time-jobs";

  const { services, loading, error, sortOrder = "newest" } = useSelector((state) => state.services);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [frequencyFilter, setFrequencyFilter] = useState(
    isOneTimeView ? "one-time" : "all"
  );
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showBulkConfirm, setShowBulkConfirm] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);

  useEffect(() => {
    setFrequencyFilter(isOneTimeView ? "one-time" : "all");
  }, [isOneTimeView]);

  const { isAdmin } = usePermission();

  useEffect(() => {
    dispatch(fetchServices());
    dispatch(fetchCustomers());
    if (isAdmin) {
      dispatch(fetchEmployees());
    }
  }, [dispatch, isAdmin]);

  const serviceList = Array.isArray(services) ? services : [];

  const relevantServices = isOneTimeView
    ? serviceList.filter((s) => normalizeFrequency(s.frequency) === "one-time")
    : serviceList;

  const dueCount = relevantServices.filter((service) => {
    return service.status === "due";
  }).length;

  const completedCount = relevantServices.filter((service) => {
    return service.status === "completed";
  }).length;

  const filteredServices = serviceList.filter((service) => {
    const searchLower = search.toLowerCase();
    const jobIdentifier = (service.jobNo || service.customer?.jobNo || "").toLowerCase();
    const customerDisplayName = (service.customerName || service.customer?.fullName || "").toLowerCase();

    const matchesSearch =
      (service.serviceName?.toLowerCase() || "").includes(searchLower) ||
      (service.frequency?.toLowerCase() || "").includes(searchLower) ||
      (service.employee?.fullName?.toLowerCase() || "").includes(searchLower) ||
      (service.operatorName?.toLowerCase() || "").includes(searchLower) ||
      customerDisplayName.includes(searchLower) ||
      (service.customer?.fullName?.toLowerCase() || "").includes(searchLower) ||
      (service.jobNo?.toLowerCase() || "").includes(searchLower) ||
      (service.customer?.jobNo?.toLowerCase() || "").includes(searchLower) ||
      jobIdentifier.includes(searchLower);

    const matchesStatus =
      statusFilter === "all" ? true : service.status === statusFilter;

    const matchesFrequency =
      frequencyFilter === "all"
        ? true
        : normalizeFrequency(service.frequency) === normalizeFrequency(frequencyFilter);

    return matchesSearch && matchesStatus && matchesFrequency;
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
  } = useBulkSelection(filteredServices);

  useEffect(() => {
    exitSelectionMode();
  }, [isOneTimeView, exitSelectionMode]);

  const handleConfirmBulkDelete = async () => {
    if (isBulkDeleting || selectedCount === 0) return;
    try {
      setIsBulkDeleting(true);
      const res = await dispatch(bulkDeleteServices(selectedIds)).unwrap();
      notifyBulkDeleteResult(res, isOneTimeView ? "one time jobs" : "services");
      setShowBulkConfirm(false);
      exitSelectionMode();
      dispatch(fetchServices());
    } catch (err) {
      toast.error(getErrorMessage(err, "Failed to delete selected services."));
    } finally {
      setIsBulkDeleting(false);
    }
  };

  const getStatusColor = (status) => {
    switch (status) {
      case "completed":
        return "bg-green-100 text-green-700";

      case "due":
        return "bg-red-100 text-red-700";

      case "expired":
        return "bg-red-100 text-red-700";

      case "active":
        return "bg-blue-100 text-blue-700";

      case "pending":
        return "bg-yellow-100 text-yellow-700";

      default:
        return "bg-gray-100 text-gray-700";
    }
  };

  const customerHeader =
    frequencyFilter === "one-time"
      ? "Job No. / Customer"
      : frequencyFilter === "all"
      ? "Customer / Job No."
      : "Customer";

  return (
    <div className="min-h-screen bg-[#f5f7fb] p-4 sm:p-6 lg:p-8">
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:justify-between sm:items-center">
        <div>
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-3xl font-bold text-slate-900">
              {isOneTimeView ? "One Time Jobs" : "Services"}
            </h1>
            {isOneTimeView && (
              <span className="text-xs bg-amber-100 text-amber-900 font-bold px-3 py-1 rounded-full border border-amber-200">
                Viewing: One Time Job
              </span>
            )}
          </div>
          <p className="text-slate-500 mt-1">
            {isOneTimeView
              ? "Manage and track One Time Job services, service papers, and payment tracking"
              : "Manage and track services and schedules"}
          </p>
        </div>
        <button
          className="bg-blue-800/80 text-white hover:bg-blue-600 px-5 py-2.5 rounded-lg flex items-center gap-2 self-start sm:self-auto cursor-pointer transition shadow-sm"
          onClick={() => setShowCreateModal(true)}
        >
          <FaPlus /> {isOneTimeView ? "Add One Time Job" : "Add Service"}
        </button>
      </div>

      {/* Top Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-5 mb-8">
        {[
          {
            key: "all",
            label: isOneTimeView ? "All One Time Jobs" : "All Services",
            count: relevantServices.length,
            color: "text-slate-900",
            background: "bg-slate-50 border-slate-100",
            onClick: () => setStatusFilter("all"),
          },
          {
            key: "due",
            label: "Due Services",
            count: dueCount,
            color: "text-red-700",
            background: "bg-red-50 border-red-100",
            onClick: () => setStatusFilter("due"),
          },
          {
            key: "completed",
            label: "Completed",
            count: completedCount,
            color: "text-green-700",
            background: "bg-green-50 border-green-100",
            onClick: () => setStatusFilter("completed"),
          },
        ].map((card) => (
          <button
            key={card.key}
            type="button"
            onClick={card.onClick}
            className={`border rounded-2xl p-6 text-left shadow-sm transition hover:shadow-md ${card.background}`}
          >
            <p className="text-sm font-medium text-slate-600">{card.label}</p>
            <p className={`text-5xl font-bold mt-2 ${card.color}`}>
              {card.count}
            </p>
            <p className="text-xs text-slate-500 mt-2">Click to view</p>
          </button>
        ))}
      </div>

      {/* Search and Frequency Filter Section */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-100 p-4 mb-6 space-y-3.5">
        {/* Search Bar + Sort + Bulk Select */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="relative flex-1">
            <FaSearch className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 text-sm" />
            <input
              type="search"
              placeholder="Search services by name, frequency, or employee..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="w-full pl-11 pr-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50/50 hover:bg-white focus:bg-white outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 text-sm text-slate-800 placeholder-slate-400 transition"
            />
          </div>
          <SortOrderSelect
            id={isOneTimeView ? "one-time-jobs-sort-order" : "services-sort-order"}
            value={sortOrder}
            onChange={(nextOrder) => {
              if (nextOrder === sortOrder) return;
              dispatch(fetchServices(nextOrder));
            }}
          />
          {isAdmin && (
            <BulkSelectControls
              selectionMode={selectionMode}
              selectedCount={selectedCount}
              totalVisibleCount={filteredServices.length}
              allVisibleSelected={allVisibleSelected}
              onEnterSelectionMode={enterSelectionMode}
              onExitSelectionMode={exitSelectionMode}
              onToggleAllVisible={toggleAllVisible}
              onDeleteSelected={() => setShowBulkConfirm(true)}
            />
          )}
        </div>

        {/* Filters - Dedicated Full Line Under Search */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-thin">
          <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider shrink-0 mr-1">
            Frequency:
          </span>
          {[
            { value: "all", label: "All Frequencies" },
            { value: "one-time", label: "One Time" },
            { value: "weekly", label: "Weekly" },
            { value: "twice a week", label: "Twice a Week" },
            { value: "monthly", label: "Monthly" },
            { value: "Fourth nightly", label: "Fourth nightly" },
            { value: "Quarterly", label: "Quarterly" },
            { value: "Half-Yearly", label: "Half-Yearly" },
            { value: "Yearly 3 services", label: "Yearly 3 services" },
            { value: "Yearly", label: "Yearly" },
          ].map((frequency) => {
            const isActive = frequencyFilter === frequency.value;
            return (
              <button
                type="button"
                key={frequency.value}
                onClick={() => setFrequencyFilter(frequency.value)}
                className={`whitespace-nowrap px-4 py-1.5 rounded-lg text-xs font-medium transition-all ${
                  isActive
                    ? "bg-blue-600 text-white shadow-sm shadow-blue-200"
                    : "bg-slate-100/80 hover:bg-slate-200/80 text-slate-600 hover:text-slate-900"
                }`}
              >
                {frequency.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Services List Table */}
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
                          aria-label="Select all services on page"
                          className="w-4 h-4 rounded border-slate-300 text-blue-600 cursor-pointer"
                        />
                      ),
                    },
                  ]
                : []),
              { key: "customerOrJob", label: customerHeader, width: "18%" },
              { key: "service", label: "Service Name", width: "18%" },
              { key: "freq", label: "Frequency", width: "12%" },
              { key: "assigned", label: "Assigned To", width: "15%" },
              { key: "date", label: "Service Date", width: "11%" },
              { key: "nextDate", label: "Next Date", width: "14%" },
              { key: "amount", label: "Amount", width: "10%" },
              { key: "status", label: "Status", width: "10%" },
            ]}
            loading={loading}
            error={error}
            emptyMessage="No Services Found"
            minWidth="min-w-[1100px]"
          >
            {filteredServices.map((service) => {
              const isSelected = selectedSet.has(String(service._id));
              return (
              <tr
                key={service._id}
                className={`border-t border-slate-100 hover:bg-slate-50 cursor-pointer transition ${
                  isSelected ? "bg-blue-50/60" : ""
                }`}
                onClick={() =>
                  selectionMode
                    ? toggleOne(service._id)
                    : navigate(`/services/${service._id}`)
                }
              >
                {selectionMode && (
                  <td
                    className="p-3.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleOne(service._id)}
                      aria-label={`Select ${service.serviceName}`}
                      className="w-4 h-4 rounded border-slate-300 text-blue-600 cursor-pointer"
                    />
                  </td>
                )}
                <td className="p-3.5 font-medium text-slate-900">
                  {frequencyFilter === "one-time" ? (
                    <div className="flex flex-col items-start gap-0.5">
                      <span className="font-mono text-sm font-semibold text-blue-900 bg-blue-50 border border-blue-200/80 px-2.5 py-1 rounded-md inline-block">
                        {service.jobNo || service.customer?.jobNo || "-"}
                      </span>
                      {(service.customerName || service.customer?.fullName) && (
                        <span
                          className="text-xs text-slate-500 truncate max-w-[180px]"
                          title={service.customerName || service.customer?.fullName}
                        >
                          {service.customerName || service.customer?.fullName}
                        </span>
                      )}
                    </div>
                  ) : isOneTimeJobService(service) ? (
                    <div className="flex flex-col items-start gap-0.5">
                      <span className="font-mono text-xs font-semibold text-blue-900 bg-blue-50 border border-blue-200/80 px-2 py-0.5 rounded">
                        {service.jobNo || service.customer?.jobNo || "-"}
                      </span>
                      {(service.customerName || service.customer?.fullName) && (
                        <span
                          className="text-xs text-slate-500 truncate max-w-[180px]"
                          title={service.customerName || service.customer?.fullName}
                        >
                          {service.customerName || service.customer?.fullName}
                        </span>
                      )}
                    </div>
                  ) : (
                    <TooltipCell
                      value={service.customerName || service.customer?.fullName}
                      maxWidth="max-w-[180px]"
                    />
                  )}
                </td>

            <td className="p-3.5 font-medium text-slate-700">
              <div className="flex flex-col items-start gap-1">
                <TooltipCell value={service.serviceName} maxWidth="max-w-[180px]" />
                {(service.packageId?.packageReference ||
                  service.packageMeta?.packageReference) && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200/80">
                    Pkg: {service.packageId?.packageReference || service.packageMeta?.packageReference}
                  </span>
                )}
              </div>
            </td>

            <td className="p-3.5 capitalize text-slate-600">
              {service.frequency || "-"}
            </td>

            <td className="p-3.5 text-slate-700">
              <TooltipCell value={service.employee?.fullName || service.operatorName} maxWidth="max-w-[150px]" />
            </td>

            <td className="p-3.5 text-slate-700 whitespace-nowrap">
              {formatDate(service.serviceDate)}
            </td>

            <td className="p-3.5 text-slate-700">
              {isMultiDateFrequency(service.frequency) ? (
                <div className="flex flex-col gap-1 max-h-24 overflow-y-auto pr-1">
                  {(Array.isArray(service.upcomingServiceDates) &&
                  service.upcomingServiceDates.length > 0
                    ? service.upcomingServiceDates
                    : calculateServiceDates(
                        service.serviceDate,
                        service.frequency
                      ).upcomingServiceDates
                  ).map((d, idx) => (
                    <span
                      key={idx}
                      className="text-xs bg-slate-100 text-slate-700 px-2 py-0.5 rounded-md inline-block whitespace-nowrap"
                    >
                      {formatDate(d)}
                    </span>
                  ))}
                </div>
              ) : (
                <span className="whitespace-nowrap">
                  {formatDate(
                    getEffectiveNextServiceDate(service),
                    "No Upcoming Service"
                  )}
                </span>
              )}
            </td>

            <td className="p-3.5 font-semibold text-slate-900 whitespace-nowrap">
              {service.amount !== null && service.amount !== undefined ? (
                <div>Rs. {Number(service.amount).toLocaleString()}</div>
              ) : (
                <div className="text-xs font-semibold text-amber-700">Not Decided</div>
              )}
              <div className="text-[11px] font-normal text-slate-500">
                {formatPaymentBasis(service.paymentBasis)}
              </div>
            </td>

            <td className="p-3.5">
              <span
                className={`px-3 py-1 rounded-full text-xs font-medium capitalize whitespace-nowrap ${getStatusColor(
                  service.status
                )}`}
              >
                {service.status}
              </span>
            </td>
          </tr>
              );
            })}
      </DataTable>

      {showCreateModal && (
        <CreateServiceModal
          onClose={() => setShowCreateModal(false)}
          initialFrequency={isOneTimeView ? "one-time" : "monthly"}
        />
      )}

      <BulkDeleteConfirmModal
        isOpen={showBulkConfirm}
        onClose={() => setShowBulkConfirm(false)}
        onConfirm={handleConfirmBulkDelete}
        count={selectedCount}
        entityLabel={isOneTimeView ? "one time job" : "service"}
        entityPlural={isOneTimeView ? "one time jobs" : "services"}
        description="Services with recorded payments or linked active invoices will be skipped automatically to preserve financial and billing integrity."
        isDeleting={isBulkDeleting}
      />
    </div>
  );
}

export default Services;
