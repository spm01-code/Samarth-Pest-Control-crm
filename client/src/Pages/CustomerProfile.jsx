import { useEffect, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import {
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";

import EditCustomerModal from "../Components/EditCustomerModel";
import CreateServiceModal from "../Components/CreateServiceModel";
import CreateInvoiceModal from "../Components/CreateInvoiceModel";
import CreateQuotationModal from "../Components/CreateQuotationModel";
import CreatePackageModal from "../Components/CreatePackageModal";
import EditPackageModal from "../Components/EditPackageModal";

import {
  fetchCustomerById,
  removeCustomer,
} from "../slices/customerSlice";
import { restoreCustomer } from "../API/customerAPI";
import { fetchServices } from "../slices/serviceSlice";
import { fetchInvoices } from "../slices/invoiceSlice";
import { fetchEmployees } from "../slices/employeeSlice";
import { fetchCustomerQuotations } from "../slices/quotationSlice";
import { fetchRenewals } from "../slices/renewalSlice";
import { fetchCustomerPackages } from "../slices/packageSlice";
import { FaArrowLeft } from "react-icons/fa";
import {
  isMultiDateFrequency,
  calculateServiceDates,
  getEffectiveNextServiceDate,
} from "../utils/serviceDateCalculator";
import { toast } from "../utils/toast";
import { getErrorMessage } from "../utils/errorHandler";
import usePermission from "../hooks/usePermission";
import TooltipCell from "../Components/TooltipCell";
import DataTable from "../Components/DataTable";
import { formatDateOnly as formatDate } from "../utils/dateUtils";
import { formatPaymentBasis } from "../utils/paymentBasis";

function CustomerProfile() {
  const { id } = useParams();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const activeTab = searchParams.get("tab") || "info";

  const [showEditModal, setShowEditModal] = useState(false);
  const [showServiceModal, setShowServiceModal] = useState(false);
  const [showPackageModal, setShowPackageModal] = useState(false);
  const [editingPackage, setEditingPackage] = useState(null);
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [showQuotationModal, setShowQuotationModal] = useState(false);
  const [quotationType, setQuotationType] = useState("PC");

  const token = useSelector((state) => state.auth.token);
  const { selectedCustomer, loading } = useSelector((state) => state.customer);
  const { isAdmin, canEdit, canDelete } = usePermission();
  const servicesState = useSelector((state) => state.services);
  const invoiceState = useSelector((state) => state.invoice);
  const quotationState = useSelector((state) => state.quotation);
  const renewalState = useSelector((state) => state.renewal || {});
  const packageState = useSelector((state) => state.package || {});

  const services = servicesState.services || [];
  const invoices = invoiceState.invoices || [];
  const quotations = Array.isArray(quotationState.quotations)
    ? quotationState.quotations
    : [];
  const renewals = Array.isArray(renewalState.renewals) ? renewalState.renewals : [];
  const rawCustomerPackages = Array.isArray(packageState.customerPackages)
    ? packageState.customerPackages
    : [];

  useEffect(() => {
    dispatch(fetchCustomerById(id));
    dispatch(fetchServices());
    dispatch(fetchInvoices());
    if (isAdmin) {
      dispatch(fetchEmployees());
    }
    dispatch(fetchCustomerQuotations(id));
    dispatch(fetchRenewals());
    dispatch(fetchCustomerPackages(id));
  }, [dispatch, id, isAdmin]);

  const openTab = (tabName) => {
    setSearchParams({ tab: tabName });
  };

  const getCustomerId = (data) => {
    if (!data) return "";

    if (typeof data === "string") {
      return data;
    }

    return data._id;
  };

  const customerServices = services.filter((service) => {
    return String(getCustomerId(service.customer)) === String(id);
  });

  const customerInvoices = invoices.filter((invoice) => {
    return String(getCustomerId(invoice.customer)) === String(id);
  });

  const customerQuotations = quotations.filter((quotation) => {
    return String(getCustomerId(quotation.customer)) === String(id);
  });

  const customerRenewals = renewals.filter((renewal) => {
    return String(getCustomerId(renewal.customer)) === String(id);
  });

  const customerPackages = rawCustomerPackages.filter((pkg) => {
    return String(getCustomerId(pkg.customer)) === String(id);
  });

  const getQuotationTotal = (quotation) => {
    if (
      quotation.totalAmount !== null &&
      quotation.totalAmount !== undefined &&
      quotation.totalAmount !== "" &&
      Number.isFinite(Number(quotation.totalAmount))
    ) {
      return Number(quotation.totalAmount);
    }

    const quotationServices = Array.isArray(quotation.services)
      ? quotation.services
      : [];

    return quotationServices.reduce(
      (total, service) => total + (Number(service.cost) || 0),
      0,
    );
  };

  const handleDelete = async () => {
    const jobMsg = selectedCustomer.jobNo
      ? `\n\nDeleting this customer will archive their record and release Job Number "${selectedCustomer.jobNo}" back to the pool for reuse by new customers.`
      : "";
    const confirmDelete = window.confirm(
      `Are you sure you want to delete and archive this customer?${jobMsg}`
    );

    if (!confirmDelete) return;

    try {
      const result = await dispatch(removeCustomer(selectedCustomer._id));

      if (removeCustomer.fulfilled.match(result)) {
        navigate("/");
        toast.success("Customer archived and Job Number released successfully.");
      } else {
        toast.error(
          getErrorMessage(
            result.payload || result.error,
            "Failed to delete customer. Please try again."
          )
        );
      }
    } catch (error) {
      toast.error(
        getErrorMessage(
          error,
          "Failed to delete customer. Please try again."
        )
      );
    }
  };

  const handleRestore = async () => {
    try {
      const res = await restoreCustomer(selectedCustomer._id, token);
      toast.success(res.message || "Customer restored successfully.");
      dispatch(fetchCustomerById(id));
    } catch (err) {
      toast.error(err.message || "Failed to restore customer");
    }
  };

  if (loading && !selectedCustomer) {
    return (
      <div className="bg-white rounded-2xl shadow p-6">
        Loading customer...
      </div>
    );
  }

  if (!selectedCustomer) {
    return (
      <div className="bg-white rounded-2xl shadow p-6">
        Customer not found
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f5f7fb] p-4 sm:p-6 lg:p-8">
      <button
        onClick={() => navigate("/")}
        className="mb-4 bg-white px-4 py-2 rounded-lg shadow hover:bg-slate-100 flex items-center gap-2"
      >
        <FaArrowLeft />Back
      </button>

      <div className="bg-white rounded-3xl shadow p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div className="flex items-center gap-6">
            <div className="w-28 h-28 rounded-full bg-gradient-to-br from-blue-500 to-blue-800/80 text-white flex items-center justify-center text-5xl font-bold">
              {selectedCustomer.fullName?.charAt(0)?.toUpperCase()}
            </div>

            <div>
              <h1 className="text-3xl font-bold">
                {selectedCustomer.fullName}
              </h1>

              <div className="flex items-center gap-2 mt-1">
                <span className="text-slate-600 font-semibold text-lg">Job No:</span>
                <span className="font-mono font-bold text-lg text-cyan-700 bg-cyan-50 px-2.5 py-0.5 rounded-lg border border-cyan-200">
                  {selectedCustomer.jobNo || selectedCustomer.archivedJobNo || "—"}
                </span>
                {selectedCustomer.isArchived && (
                  <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300">
                    ARCHIVED (Slot Released)
                  </span>
                )}
              </div>

              <p className="text-gray-700 mt-1">
                {selectedCustomer.phone || selectedCustomer.alternatePhone || "No phone registered"}
              </p>

              <span
                className={`inline-block mt-3 px-3 py-1 rounded-full text-sm capitalize ${
                  selectedCustomer.isArchived
                    ? "bg-amber-100 text-amber-700"
                    : selectedCustomer.status === "active"
                    ? "bg-green-100 text-green-700"
                    : "bg-red-100 text-red-700"
                }`}
              >
                {selectedCustomer.isArchived ? "Archived" : selectedCustomer.status}
              </span>
            </div>
          </div>

          {isAdmin && (
            <div className="flex gap-3 items-center">
              {!selectedCustomer.isArchived ? (
                <>
                  <button
                    onClick={() => setShowEditModal(true)}
                    className="bg-blue-600 text-white px-6 py-2 rounded-lg hover:bg-blue-700 cursor-pointer"
                  >
                    Edit
                  </button>

                  <button
                    onClick={handleDelete}
                    className="bg-red-600 text-white px-6 py-2 rounded-lg hover:bg-red-700 cursor-pointer"
                  >
                    Archive Customer
                  </button>
                </>
              ) : (
                <button
                  onClick={handleRestore}
                  className="bg-emerald-600 text-white px-6 py-2.5 rounded-lg hover:bg-emerald-700 font-bold shadow-md cursor-pointer flex items-center gap-2"
                >
                  Restore Customer
                </button>
              )}
            </div>
          )}
        </div>

        {selectedCustomer.isArchived && (
          <div className="mt-6 bg-amber-50 border border-amber-300 rounded-2xl p-4 flex items-center justify-between text-amber-900 text-xs font-medium">
            <span>
              ⚠️ <strong>Customer is currently archived:</strong> Their previous Job Number (
              <strong className="font-mono">{selectedCustomer.archivedJobNo || selectedCustomer.jobNo}</strong>) was
              released for reuse. Clicking <strong>Restore Customer</strong> will reclaim the original number if still available, or automatically allocate the smallest available number in their prefix.
            </span>
          </div>
        )}

        <div className="flex flex-wrap gap-3 mt-8 border-b">
          <button
            onClick={() => openTab("info")}
            className={`px-5 py-3 ${
              activeTab === "info"
                ? "border-b-4 border-cyan-600 text-cyan-700 font-semibold"
                : "text-gray-500"
            }`}
          >
            Customer Info
          </button>

          <button
            onClick={() => openTab("services")}
            className={`px-5 py-3 ${
              activeTab === "services"
                ? "border-b-4 border-cyan-600 text-cyan-700 font-semibold"
                : "text-gray-500"
            }`}
          >
            Services ({customerServices.length})
          </button>

          <button
            onClick={() => openTab("packages")}
            className={`px-5 py-3 ${
              activeTab === "packages"
                ? "border-b-4 border-cyan-600 text-cyan-700 font-semibold"
                : "text-gray-500"
            }`}
          >
            Packages ({customerPackages.length})
          </button>

          <button
            onClick={() => openTab("renewals")}
            className={`px-5 py-3 ${
              activeTab === "renewals"
                ? "border-b-4 border-cyan-600 text-cyan-700 font-semibold"
                : "text-gray-500"
            }`}
          >
            Contract Renewals ({customerRenewals.length})
          </button>

          <button
            onClick={() => openTab("invoices")}
            className={`px-5 py-3 ${
              activeTab === "invoices"
                ? "border-b-4 border-cyan-600 text-cyan-700 font-semibold"
                : "text-gray-500"
            }`}
          >
            Invoices ({customerInvoices.length})
          </button>

          <button
            onClick={() => openTab("quotations")}
            className={`px-5 py-3 ${
              activeTab === "quotations"
                ? "border-b-4 border-cyan-600 text-cyan-700 font-semibold"
                : "text-gray-500"
            }`}
          >
            Quotations ({customerQuotations.length})
          </button>

          <button
            onClick={() => openTab("other")}
            className={`px-5 py-3 ${
              activeTab === "other"
                ? "border-b-4 border-cyan-600 text-cyan-700 font-semibold"
                : "text-gray-500"
            }`}
          >
            Other
          </button>
        </div>

        <div className="mt-6">
          {activeTab === "info" && (
            <div className="grid md:grid-cols-2 gap-6">
              <div className="border rounded-2xl p-5">
                <h2 className="text-xl font-semibold mb-4">
                  Contact Information
                </h2>

                <p>
                  <strong>Phone:</strong> {selectedCustomer.phone}
                </p>
                <p className="mt-2">
                  <strong>Alternate Phone:</strong>{" "}
                  {selectedCustomer.alternatePhone || "-"}
                </p>
                <p className="mt-2">
                  <strong>Email:</strong> {selectedCustomer.email || "-"}
                </p>
              </div>

              <div className="border rounded-2xl p-5">
                <h2 className="text-xl font-semibold mb-4">
                  Customer Details
                </h2>

                <p>
                  <strong>Job No:</strong> {selectedCustomer.jobNo || "-"}
                </p>
                <p className="mt-2 capitalize">
                  <strong>Type:</strong> {selectedCustomer.customerType}
                </p>
                <p className="mt-2">
                  <strong>Company:</strong>{" "}
                  {selectedCustomer.companyName || "-"}
                </p>
                <p className="mt-2 capitalize">
                  <strong>Status:</strong> {selectedCustomer.status}
                </p>
              </div>

              <div className="border rounded-2xl p-5 md:col-span-2">
                <h2 className="text-xl font-semibold mb-4">Address</h2>
                <p>{selectedCustomer.address}</p>
              </div>
            </div>
          )}

          {activeTab === "services" && (
            <div>
              <div className="flex justify-between items-center mb-5">
                <h2 className="text-xl font-semibold">Services</h2>

                <button
                  onClick={() => setShowServiceModal(true)}
                  className="bg-cyan-600 text-white px-4 py-2 rounded-lg"
                >
                  Add Service
                </button>
              </div>

              {servicesState.loading && <p>Loading services...</p>}

              {!servicesState.loading && customerServices.length === 0 && (
                <div className="bg-slate-100 rounded-2xl p-8 text-center text-gray-500">
                  No services found for this customer.
                </div>
              )}

              <div className="space-y-4">
                {customerServices.map((service) => (
                  <div
                    key={service._id}
                    onClick={() => navigate(`/services/${service._id}`)}
                    className="border rounded-2xl p-5 cursor-pointer hover:bg-slate-50"
                  >
                    <div className="flex justify-between gap-4">
                      <div>
                        <h3 className="font-semibold text-lg">
                          {service.serviceName}
                        </h3>
                        <p className="text-gray-500">
                          Frequency: {service.frequency}
                        </p>
                        {isMultiDateFrequency(service.frequency) ? (
                          <p className="text-gray-500">
                            Upcoming Dates:{" "}
                            {(Array.isArray(service.upcomingServiceDates) &&
                            service.upcomingServiceDates.length > 0
                              ? service.upcomingServiceDates
                              : calculateServiceDates(
                                  service.serviceDate,
                                  service.frequency
                                ).upcomingServiceDates
                            )
                              .map((d) => formatDate(d))
                              .join(", ")}
                          </p>
                        ) : (
                          <p className="text-gray-500">
                            Next Service:{" "}
                            {formatDate(
                              getEffectiveNextServiceDate(service),
                              "No Upcoming Service"
                            )}
                          </p>
                        )}
                        <p className="text-gray-500">
                          Assigned To: {service.employee?.fullName || "-"}
                        </p>
                      </div>

                      <div className="text-right">
                        <p className="font-semibold">
                          {service.amount !== null && service.amount !== undefined
                            ? `Rs. ${Number(service.amount).toLocaleString()}`
                            : "Amount Not Decided"}
                        </p>
                        <p className="text-xs text-slate-500">
                          {formatPaymentBasis(service.paymentBasis)}
                        </p>
                        <p className="capitalize text-sm text-gray-500">
                          {service.status}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === "packages" && (
            <div>
              <div className="flex justify-between items-center mb-5">
                <h2 className="text-xl font-semibold">Packages</h2>

                <button
                  type="button"
                  onClick={() => setShowPackageModal(true)}
                  className="bg-cyan-600 hover:bg-cyan-700 text-white px-4 py-2 rounded-lg text-sm font-medium transition cursor-pointer"
                >
                  Add Package
                </button>
              </div>

              {!packageState.customerPackagesLoading && customerPackages.length === 0 ? (
                <div className="bg-slate-100 rounded-2xl p-8 text-center space-y-3">
                  <p className="text-gray-500">
                    No packages found for this customer.
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowPackageModal(true)}
                    className="inline-flex items-center px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-700 text-white text-sm font-medium transition cursor-pointer"
                  >
                    Create First Package
                  </button>
                </div>
              ) : (
                <DataTable
                  headers={[
                    { key: "ref", label: "Package Ref", width: "16%" },
                    { key: "name", label: "Package Name", width: "22%" },
                    { key: "amount", label: "Package Amount", width: "14%" },
                    { key: "services", label: "Services", width: "11%" },
                    { key: "startDate", label: "Start Date", width: "12%" },
                    { key: "endDate", label: "End Date", width: "11%" },
                    { key: "status", label: "Status", width: "10%" },
                    { key: "actions", label: "Actions", width: "14%" },
                  ]}
                  loading={packageState.customerPackagesLoading}
                  error={packageState.customerPackagesError}
                  emptyMessage="No packages found for this customer."
                  minWidth="min-w-[850px]"
                >
                  {customerPackages.map((pkg) => {
                    const serviceCount = Array.isArray(pkg.services)
                      ? pkg.services.length
                      : 0;
                    const pkgStatusStyle =
                      pkg.status === "Active"
                        ? "bg-emerald-100 text-emerald-700"
                        : pkg.status === "Completed"
                        ? "bg-blue-100 text-blue-700"
                        : pkg.status === "Cancelled"
                        ? "bg-red-100 text-red-700"
                        : pkg.status === "Archived"
                        ? "bg-amber-100 text-amber-800"
                        : "bg-slate-100 text-slate-700";

                    return (
                      <tr
                        key={pkg._id}
                        onClick={() => navigate(`/packages/${pkg._id}`)}
                        className="border-t border-slate-100 hover:bg-slate-50 transition cursor-pointer"
                      >
                        <td className="p-3.5">
                          <span className="font-mono text-xs font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 px-2.5 py-1 rounded-md whitespace-nowrap">
                            {pkg.packageReference || "-"}
                          </span>
                        </td>
                        <td className="p-3.5 font-semibold text-slate-900">
                          <TooltipCell value={pkg.packageName} maxWidth="max-w-[200px]" />
                        </td>
                        <td className="p-3.5 font-bold text-slate-900 whitespace-nowrap">
                          ₹{Number(pkg.totalAmount || 0).toLocaleString("en-IN")}
                        </td>
                        <td className="p-3.5 text-slate-700 whitespace-nowrap">
                          {serviceCount} {serviceCount === 1 ? "Service" : "Services"}
                        </td>
                        <td className="p-3.5 text-slate-700 whitespace-nowrap">
                          {formatDate(pkg.startDate)}
                        </td>
                        <td className="p-3.5 text-slate-700 whitespace-nowrap">
                          {pkg.endDate ? formatDate(pkg.endDate) : "-"}
                        </td>
                        <td className="p-3.5">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${pkgStatusStyle}`}
                          >
                            {pkg.status}
                          </span>
                        </td>
                        <td
                          className="p-3.5 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => navigate(`/packages/${pkg._id}`)}
                              className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition"
                            >
                              View
                            </button>
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => setEditingPackage(pkg)}
                                className="bg-slate-800 hover:bg-black text-white px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition"
                              >
                                Edit
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </DataTable>
              )}
            </div>
          )}

          {activeTab === "renewals" && (
            <div>
              <div className="flex justify-between items-center mb-5">
                <h2 className="text-xl font-semibold">Contract Renewals (AMC)</h2>
              </div>

              <DataTable
                headers={[
                  { key: "cNo", label: "Contract No", width: "20%" },
                  { key: "service", label: "Service Name", width: "28%" },
                  { key: "freq", label: "Frequency", width: "16%" },
                  { key: "amount", label: "Total Amount", width: "16%" },
                  { key: "endDate", label: "End Date", width: "12%" },
                  { key: "action", label: "Action", width: "80px" },
                ]}
                loading={renewalState.loading}
                emptyMessage="No contract renewals found for this customer."
                minWidth="min-w-[700px]"
              >
                {customerRenewals.map((renewal) => (
                  <tr key={renewal._id} className="border-t border-slate-100 hover:bg-slate-50 transition">
                    <td className="p-3.5 font-semibold text-slate-900">
                      <TooltipCell value={renewal.renewalNumber} maxWidth="max-w-[140px]" />
                    </td>
                    <td className="p-3.5 text-slate-700 font-medium">
                      <TooltipCell value={renewal.services?.map((s) => s.serviceName).join(", ") || "Pest Control"} maxWidth="max-w-[220px]" />
                    </td>
                    <td className="p-3.5 text-slate-600">
                      {renewal.services?.[0]?.frequency || renewal.paymentTerm || "-"}
                    </td>
                    <td className="p-3.5 font-semibold text-slate-900 whitespace-nowrap">
                      ₹{Number(renewal.totalAmount || 0).toLocaleString("en-IN")}
                    </td>
                    <td className="p-3.5 text-slate-700 whitespace-nowrap">
                      {formatDate(renewal.contractEndDate)}
                    </td>
                    <td className="p-3.5 text-right">
                      <button
                        onClick={() => navigate(`/renewals/${renewal._id}`)}
                        className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition"
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </DataTable>
            </div>
          )}

          {activeTab === "invoices" && (
            <div>
              <div className="flex justify-between items-center mb-5">
                <h2 className="text-xl font-semibold">Invoices</h2>

                <button
                  onClick={() => setShowInvoiceModal(true)}
                  className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium transition cursor-pointer"
                >
                  Create Invoice
                </button>
              </div>

              <DataTable
                headers={[
                  { key: "invNo", label: "Invoice No", width: "25%" },
                  { key: "amount", label: "Amount", width: "22%" },
                  { key: "status", label: "Status", width: "23%" },
                  { key: "dueDate", label: "Due Date", width: "20%" },
                  { key: "action", label: "Action", width: "10%" },
                ]}
                loading={invoiceState.loading}
                emptyMessage="No invoices found for this customer."
                minWidth="min-w-[650px]"
              >
                {customerInvoices.map((invoice) => (
                  <tr key={invoice._id} className="border-t border-slate-100 hover:bg-slate-50 transition">
                    <td className="p-3.5 font-semibold text-slate-900">
                      <TooltipCell value={invoice.invoiceNumber} maxWidth="max-w-[150px]" />
                    </td>
                    <td className="p-3.5 font-bold text-slate-900 whitespace-nowrap">
                      Rs. {invoice.totalAmount?.toLocaleString()}
                    </td>
                    <td className="p-3.5">
                      <span className="px-3 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 whitespace-nowrap">
                        {invoice.paymentStatus}
                      </span>
                    </td>
                    <td className="p-3.5 text-slate-700 whitespace-nowrap">
                      {formatDate(invoice.dueDate)}
                    </td>
                    <td className="p-3.5 text-right">
                      <button
                        onClick={() => navigate(`/invoices/${invoice._id}`)}
                        className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition"
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </DataTable>
            </div>
          )}

          {activeTab === "quotations" && (
            <div>
              <div className="flex justify-between items-center mb-5">
                <h2 className="text-xl font-semibold">Quotations</h2>

                <div className="flex gap-2">
                  <button
                    onClick={() => {
                      setQuotationType("PC");
                      setShowQuotationModal(true);
                    }}
                    className="bg-cyan-600 hover:bg-cyan-700 text-white px-3.5 py-2 rounded-lg text-sm font-medium transition cursor-pointer"
                  >
                    + PC Quotation
                  </button>
                  <button
                    onClick={() => {
                      setQuotationType("ATT");
                      setShowQuotationModal(true);
                    }}
                    className="bg-amber-600 hover:bg-amber-700 text-white px-3.5 py-2 rounded-lg text-sm font-medium transition cursor-pointer shadow-sm"
                  >
                    + ATT Quotation
                  </button>
                </div>
              </div>

              <DataTable
                headers={[
                  { key: "qNo", label: "Quotation No", width: "20%" },
                  { key: "date", label: "Date", width: "15%" },
                  { key: "services", label: "Services / Treatments", width: "25%" },
                  { key: "total", label: "Total", width: "18%" },
                  { key: "status", label: "Status", width: "14%" },
                  { key: "action", label: "Action", width: "8%" },
                ]}
                loading={quotationState.loading}
                error={quotationState.error}
                emptyMessage="No quotations found for this customer."
                minWidth="min-w-[700px]"
              >
                {customerQuotations.map((quotation) => (
                  <tr key={quotation._id} className="border-t border-slate-100 hover:bg-slate-50 transition">
                    <td className="p-3.5 font-semibold text-slate-900">
                      <div className="flex items-center gap-1.5">
                        <TooltipCell value={quotation.quotationNumber} maxWidth="max-w-[130px]" />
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
                    </td>
                    <td className="p-3.5 text-slate-700 whitespace-nowrap">
                      {formatDate(quotation.quotationDate)}
                    </td>
                    <td className="p-3.5 text-slate-700 font-medium">
                      {quotation.quotationType === "ATT"
                        ? `${quotation.treatments?.length || 0} treatments`
                        : `${quotation.services?.length || 0} services`}
                    </td>
                    <td className="p-3.5 font-semibold text-slate-900 whitespace-nowrap">
                      {quotation.quotationType === "ATT"
                        ? "-"
                        : `₹${getQuotationTotal(quotation).toLocaleString("en-IN", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}`}
                    </td>
                    <td className="p-3.5">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${
                          quotation.status === "Accepted"
                            ? "bg-green-100 text-green-700"
                            : quotation.status === "Rejected"
                              ? "bg-red-100 text-red-700"
                              : quotation.status === "Sent"
                                ? "bg-blue-100 text-blue-700"
                                : "bg-gray-100 text-gray-700"
                        }`}
                      >
                        {quotation.status}
                      </span>
                    </td>
                    <td className="p-3.5 text-right">
                      <button
                        onClick={() => navigate(`/quotations/${quotation._id}`)}
                        className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition"
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </DataTable>
            </div>
          )}

          {activeTab === "other" && (
            <div className="bg-slate-100 rounded-2xl p-8 text-center text-gray-500">
              Other customer related information will show here.
            </div>
          )}
        </div>
      </div>

      <EditCustomerModal
        isOpen={showEditModal}
        onClose={() => setShowEditModal(false)}
        customer={selectedCustomer}
      />

      {showServiceModal && (
        <CreateServiceModal
          onClose={() => setShowServiceModal(false)}
          initialCustomer={selectedCustomer}
          onCreated={() => dispatch(fetchServices())}
        />
      )}

      <CreateInvoiceModal
        isOpen={showInvoiceModal}
        onClose={() => setShowInvoiceModal(false)}
        initialCustomer={selectedCustomer}
        onCreated={() => dispatch(fetchInvoices())}
      />

      <CreateQuotationModal
        isOpen={showQuotationModal}
        initialType={quotationType}
        onClose={() => setShowQuotationModal(false)}
        initialCustomer={selectedCustomer}
        onCreated={() => dispatch(fetchCustomerQuotations(id))}
      />

      {showPackageModal && (
        <CreatePackageModal
          initialCustomer={selectedCustomer}
          onClose={() => setShowPackageModal(false)}
          onCreated={() => {
            dispatch(fetchCustomerPackages(id));
            dispatch(fetchServices());
          }}
        />
      )}

      {editingPackage && (
        <EditPackageModal
          pkg={editingPackage}
          onClose={() => setEditingPackage(null)}
          onUpdated={() => {
            dispatch(fetchCustomerPackages(id));
            dispatch(fetchServices());
          }}
        />
      )}
    </div>
  );
}

export default CustomerProfile;
