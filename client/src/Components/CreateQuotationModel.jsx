import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useDispatch, useSelector } from "react-redux";
import { fetchCustomers } from "../slices/customerSlice";
import {
  createQuotation,
  updateQuotation,
  fetchQuotations,
} from "../slices/quotationSlice";
import { fetchCompanySettingsAPI } from "../API/companySettingAPI";
import { toast } from "../utils/toast";
import { getErrorMessage } from "../utils/errorHandler";
import { useScrollLock } from "../hooks/useScrollLock";
import { PAYMENT_BASIS_OPTIONS } from "../utils/paymentBasis";

const today = () => new Date().toLocaleDateString("en-CA");

export const DEFAULT_ATT_SUBJECT =
  "Quotation for Anti-termite treatment with 10 Years Warranty for Proposed Construction";
export const DEFAULT_ATT_SPECIFICATION =
  "Providing Material and Labour For injecting Chemical Emulsion For Pre-Constructional Anti Termite Treatment. As Per 6313 (Part II) 2013";
export const DEFAULT_ATT_EQUIPMENT =
  "Sprayers & Sprinklers Will Be Used To Ensure Proper Penetration Of Chemicals Into the Earth.";

const emptyService = () => ({
  serviceName: "",
  frequency: "",
  cost: "",
  paymentBasis: "",
  location: "",
});

const emptyTreatment = () => ({
  typeOfTreatment: "Anti Termite Pre-construction Treatment",
  warrantyPeriod: "10 Years",
  chemicalUsed: "",
  serviceCharges: "",
  paymentBasis: "",
});

const hasNumericValue = (value) =>
  value !== undefined &&
  value !== null &&
  String(value).trim() !== "" &&
  Number.isFinite(Number(value));

const MAX_QUOTATION_AMOUNT = 999999999999.99;

const validateTotalQuotationAmount = (rawValue) => {
  if (
    rawValue === undefined ||
    rawValue === null ||
    String(rawValue).trim() === ""
  ) {
    return {
      valid: false,
      message: "Total Quotation Amount (₹) is required.",
    };
  }
  const rawStr = String(rawValue).trim();
  if (!/^-?\d+(\.\d+)?$/.test(rawStr)) {
    return {
      valid: false,
      message: "Total Quotation Amount (₹) must be a valid numeric amount.",
    };
  }
  const num = Number(rawStr);
  if (!Number.isFinite(num)) {
    return {
      valid: false,
      message: "Total Quotation Amount (₹) must be a valid numeric amount.",
    };
  }
  if (num <= 0) {
    return {
      valid: false,
      message: "Total Quotation Amount (₹) must be greater than zero.",
    };
  }
  const decimalPart = rawStr.includes(".") ? rawStr.split(".")[1] : "";
  if (decimalPart.length > 2) {
    return {
      valid: false,
      message: "Total Quotation Amount (₹) can have at most 2 decimal places.",
    };
  }
  if (num > MAX_QUOTATION_AMOUNT) {
    return {
      valid: false,
      message: "Total Quotation Amount (₹) exceeds the maximum supported value.",
    };
  }
  return { valid: true, value: Number(num.toFixed(2)) };
};

const validateOptionalServiceCost = (rawValue, index) => {
  if (
    rawValue === undefined ||
    rawValue === null ||
    String(rawValue).trim() === ""
  ) {
    return { valid: true, value: null };
  }
  const costStr = String(rawValue).trim();
  if (!/^-?\d+(\.\d+)?$/.test(costStr)) {
    return {
      valid: false,
      message: `Service #${index + 1} cost must be a valid number or left blank.`,
    };
  }
  const costNum = Number(costStr);
  if (!Number.isFinite(costNum) || costNum < 0) {
    return {
      valid: false,
      message: `Service #${index + 1} cost must be a non-negative number or left blank.`,
    };
  }
  const decimalPart = costStr.includes(".") ? costStr.split(".")[1] : "";
  if (decimalPart.length > 2) {
    return {
      valid: false,
      message: `Service #${index + 1} cost can have at most 2 decimal places.`,
    };
  }
  if (costNum > MAX_QUOTATION_AMOUNT) {
    return {
      valid: false,
      message: `Service #${index + 1} cost exceeds the maximum supported value.`,
    };
  }
  return { valid: true, value: Number(costNum.toFixed(2)) };
};

const getInitialFormData = (
  initialCustomer,
  initialQuotation = null,
  initialType = "PC",
) => {
  if (initialQuotation) {
    const custId =
      typeof initialQuotation.customer === "object"
        ? initialQuotation.customer?._id
        : initialQuotation.customer;

    const snap = initialQuotation.customerSnapshot || {};
    const hasExistingCust = Boolean(custId || initialCustomer?._id);

    const isAtt = initialQuotation.quotationType === "ATT";
    const legacyServicesSum = Array.isArray(initialQuotation.services)
      ? initialQuotation.services.reduce(
          (sum, s) => sum + (hasNumericValue(s.cost) ? Number(s.cost) : 0),
          0,
        )
      : 0;
    const initialTotalAmount = hasNumericValue(initialQuotation.totalAmount)
      ? String(initialQuotation.totalAmount)
      : legacyServicesSum > 0
        ? String(legacyServicesSum)
        : "";

    return {
      quotationType: initialQuotation.quotationType || "PC",
      quotationNumber: initialQuotation.quotationNumber || "",
      quotationDate: initialQuotation.quotationDate
        ? new Date(initialQuotation.quotationDate).toISOString().slice(0, 10)
        : today(),
      customer: custId || initialCustomer?._id || "",
      customerMode: hasExistingCust ? "existing" : "manual",
      customerSnapshot: {
        fullName:
          snap.fullName ||
          snap.customerName ||
          (typeof initialQuotation.customer === "object"
            ? initialQuotation.customer?.fullName
            : "") ||
          "",
        companyName:
          snap.companyName ||
          (typeof initialQuotation.customer === "object"
            ? initialQuotation.customer?.companyName
            : "") ||
          "",
        phone:
          snap.phone ||
          (typeof initialQuotation.customer === "object"
            ? initialQuotation.customer?.phone
            : "") ||
          "",
        email:
          snap.email ||
          (typeof initialQuotation.customer === "object"
            ? initialQuotation.customer?.email
            : "") ||
          "",
        address:
          snap.address ||
          (typeof initialQuotation.customer === "object"
            ? initialQuotation.customer?.address
            : "") ||
          initialQuotation.premises ||
          "",
        contactPerson:
          snap.contactPerson ||
          (typeof initialQuotation.customer === "object"
            ? initialQuotation.customer?.contactPerson
            : "") ||
          "",
        gstNumber:
          snap.gstNumber ||
          (typeof initialQuotation.customer === "object"
            ? initialQuotation.customer?.gstNumber
            : "") ||
          "",
      },
      premises: initialQuotation.premises || "",
      totalAmount: initialTotalAmount,
      services:
        Array.isArray(initialQuotation.services) &&
        initialQuotation.services.length > 0
          ? initialQuotation.services.map((s) => ({
              serviceName: s.serviceName || "",
              frequency: s.frequency || "",
              cost: hasNumericValue(s.cost) ? String(s.cost) : "",
              paymentBasis: s.paymentBasis || "",
              location: s.location || "",
            }))
          : [emptyService()],
      paymentTerm:
        initialQuotation.paymentTerm ??
        (isAtt
          ? "Within 10 Days From The Date Of Submission Of invoice"
          : "Within 10 days from invoice submission."),
      billingTerm: initialQuotation.billingTerm || "Monthly",
      notes: initialQuotation.notes || "",
      status: initialQuotation.status || "Draft",
      subject:
        initialQuotation.subject ||
        (isAtt ? DEFAULT_ATT_SUBJECT : ""),
      specification:
        initialQuotation.specification ||
        (isAtt ? DEFAULT_ATT_SPECIFICATION : ""),
      equipment:
        initialQuotation.equipment ||
        (isAtt ? DEFAULT_ATT_EQUIPMENT : ""),
      treatments:
        Array.isArray(initialQuotation.treatments) &&
        initialQuotation.treatments.length > 0
          ? initialQuotation.treatments.map((t) => ({
              typeOfTreatment:
                t.typeOfTreatment || "Anti Termite Pre-construction Treatment",
              warrantyPeriod: t.warrantyPeriod || "10 Years",
              chemicalUsed: t.chemicalUsed || "",
              serviceCharges: t.serviceCharges || "",
              paymentBasis: t.paymentBasis || "",
            }))
          : [emptyTreatment()],
    };
  }

  const isAtt = initialType === "ATT";

  return {
    quotationType: isAtt ? "ATT" : "PC",
    quotationNumber: "",
    quotationDate: today(),
    customer: initialCustomer?._id || "",
    customerMode: "existing",
    customerSnapshot: {
      fullName: initialCustomer?.fullName || "",
      companyName: initialCustomer?.companyName || "",
      phone: initialCustomer?.phone || "",
      email: initialCustomer?.email || "",
      address: initialCustomer?.address || "",
      contactPerson: initialCustomer?.contactPerson || "",
      gstNumber: initialCustomer?.gstNumber || "",
    },
    premises: initialCustomer?.address || "",
    totalAmount: "",
    services: isAtt ? [] : [emptyService()],
    paymentTerm: isAtt
      ? "Within 10 Days From The Date Of Submission Of invoice"
      : "Within 10 days from invoice submission.",
    billingTerm: "Monthly",
    notes: "",
    status: "Draft",
    subject: isAtt ? DEFAULT_ATT_SUBJECT : "",
    specification: isAtt ? DEFAULT_ATT_SPECIFICATION : "",
    equipment: isAtt ? DEFAULT_ATT_EQUIPMENT : "",
    treatments: [emptyTreatment()],
  };
};

function CreateQuotationModal({
  isOpen,
  onClose,
  initialCustomer = null,
  initialQuotation = null,
  initialType = "PC",
  onCreated,
  onUpdated,
}) {
  useScrollLock(isOpen);
  const dispatch = useDispatch();
  const { customers = [] } = useSelector((state) => state.customer);

  const [formData, setFormData] = useState(() =>
    getInitialFormData(initialCustomer, initialQuotation, initialType),
  );
  const [customerSearch, setCustomerSearch] = useState(() => {
    if (initialQuotation?.customer && typeof initialQuotation.customer === "object") {
      return (
        initialQuotation.customer?.fullName ||
        initialQuotation.customer?.companyName ||
        ""
      );
    }
    if (initialQuotation?.customerSnapshot) {
      return (
        initialQuotation.customerSnapshot.fullName ||
        initialQuotation.customerSnapshot.companyName ||
        ""
      );
    }
    return initialCustomer?.fullName || "";
  });
  const [showCustomers, setShowCustomers] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [totalAmountError, setTotalAmountError] = useState("");

  const token = useSelector((state) => state.auth.token);
  const { quotations = [] } = useSelector((state) => state.quotation);

  useEffect(() => {
    if (!isOpen) return;

    dispatch(fetchCustomers());
    dispatch(fetchQuotations());

    if (initialQuotation) {
      setFormData(getInitialFormData(initialCustomer, initialQuotation, initialType));
      const cust = initialQuotation.customer;
      const snap = initialQuotation.customerSnapshot;
      if (typeof cust === "object" && cust?.fullName) {
        setCustomerSearch(cust.fullName || cust.companyName || "");
      } else if (snap?.fullName || snap?.companyName) {
        setCustomerSearch(snap.fullName || snap.companyName || "");
      } else {
        setCustomerSearch("");
      }
      return;
    }

    setFormData(getInitialFormData(initialCustomer, null, initialType));
    setCustomerSearch(initialCustomer?.fullName || "");
  }, [dispatch, isOpen, initialQuotation, initialCustomer, initialType]);

  const handleClose = () => {
    setFormData(getInitialFormData(initialCustomer, initialQuotation, initialType));
    const cust = initialQuotation?.customer;
    const snap = initialQuotation?.customerSnapshot;
    setCustomerSearch(
      (typeof cust === "object" ? cust?.fullName || cust?.companyName : "") ||
      snap?.fullName ||
      snap?.companyName ||
      initialCustomer?.fullName ||
      ""
    );
    setShowCustomers(false);
    setSubmitError("");
    setTotalAmountError("");
    onClose();
  };

  const handleChange = (event) => {
    const { name, value } = event.target;
    if (name === "totalAmount") {
      setFormData((current) => ({ ...current, totalAmount: value }));
      if (totalAmountError) {
        const check = validateTotalQuotationAmount(value);
        setTotalAmountError(check.valid ? "" : check.message);
      }
      return;
    }
    if (name === "quotationType") {
      setFormData((current) => {
        if (value === "ATT") {
          return {
            ...current,
            quotationType: "ATT",
            paymentTerm:
              current.paymentTerm === "Within 10 days from invoice submission."
                ? "Within 10 Days From The Date Of Submission Of invoice"
                : current.paymentTerm,
            subject:
              current.subject || DEFAULT_ATT_SUBJECT,
            specification:
              current.specification || DEFAULT_ATT_SPECIFICATION,
            equipment:
              current.equipment || DEFAULT_ATT_EQUIPMENT,
            treatments:
              current.treatments && current.treatments.length > 0
                ? current.treatments
                : [emptyTreatment()],
          };
        }
        return {
          ...current,
          quotationType: "PC",
          paymentTerm:
            current.paymentTerm === "Within 10 Days From The Date Of Submission Of invoice"
              ? "Within 10 days from invoice submission."
              : current.paymentTerm,
          billingTerm: current.billingTerm || "Monthly",
          services:
            current.services && current.services.length > 0
              ? current.services
              : [emptyService()],
        };
      });
      return;
    }
    setFormData((current) => ({ ...current, [name]: value }));
  };

  const handleServiceChange = (index, event) => {
    const { name, value } = event.target;

    setFormData((current) => ({
      ...current,
      services: current.services.map((service, serviceIndex) =>
        serviceIndex === index ? { ...service, [name]: value } : service,
      ),
    }));
  };

  const addService = () => {
    setFormData((current) => ({
      ...current,
      services: [...current.services, emptyService()],
    }));
  };

  const removeService = (index) => {
    setFormData((current) => ({
      ...current,
      services: current.services.filter(
        (_, serviceIndex) => serviceIndex !== index,
      ),
    }));
  };

  const handleTreatmentChange = (index, event) => {
    const { name, value } = event.target;

    setFormData((current) => ({
      ...current,
      treatments: current.treatments.map((treatment, treatmentIndex) =>
        treatmentIndex === index
          ? { ...treatment, [name]: value }
          : treatment,
      ),
    }));
  };

  const addTreatment = () => {
    setFormData((current) => ({
      ...current,
      treatments: [...current.treatments, emptyTreatment()],
    }));
  };

  const removeTreatment = (index) => {
    setFormData((current) => ({
      ...current,
      treatments: current.treatments.filter(
        (_, treatmentIndex) => treatmentIndex !== index,
      ),
    }));
  };

  const enteredTotalCheck = validateTotalQuotationAmount(formData.totalAmount);
  const displayedTotalAmount = enteredTotalCheck.valid
    ? enteredTotalCheck.value
    : null;

  const filteredCustomers = customers.filter((customer) => {
    const q = customerSearch.trim().toLowerCase();
    return (
      (customer.fullName?.toLowerCase() || "").includes(q) ||
      (customer.jobNo?.toLowerCase() || "").includes(q) ||
      (customer.phone?.toLowerCase() || "").includes(q) ||
      (customer.alternatePhone?.toLowerCase() || "").includes(q) ||
      (customer.companyName?.toLowerCase() || "").includes(q)
    );
  });

  const handleSnapshotChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      customerSnapshot: {
        ...prev.customerSnapshot,
        [name]: value,
      },
      ...(name === "address" && !prev.premises ? { premises: value } : {}),
    }));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setSubmitError("");
    setTotalAmountError("");
    setSubmitting(true);

    const isAtt = formData.quotationType === "ATT";
    const isManual = formData.customerMode === "manual" || !formData.customer;

    if (isManual) {
      const snapName = (formData.customerSnapshot?.fullName || customerSearch || "").trim();
      if (!snapName) {
        toast.error("Customer name is required for quotation");
        setSubmitting(false);
        return;
      }
    } else {
      if (!formData.customer) {
        toast.error("Please select a customer or switch to manual entry");
        setSubmitting(false);
        return;
      }
    }

    let validatedTotal = undefined;
    let normalizedServices = [];

    if (!isAtt) {
      const totalCheck = validateTotalQuotationAmount(formData.totalAmount);
      if (!totalCheck.valid) {
        setTotalAmountError(totalCheck.message);
        setSubmitError(totalCheck.message);
        toast.error(totalCheck.message);
        setSubmitting(false);
        return;
      }
      validatedTotal = totalCheck.value;

      for (let i = 0; i < formData.services.length; i++) {
        const service = formData.services[i];
        const costCheck = validateOptionalServiceCost(service.cost, i);
        if (!costCheck.valid) {
          setSubmitError(costCheck.message);
          toast.error(costCheck.message);
          setSubmitting(false);
          return;
        }
        normalizedServices.push({
          ...service,
          cost: costCheck.value,
          paymentBasis: service.paymentBasis || undefined,
          location: service.location || "",
        });
      }
    }

    const quotationData = {
      ...formData,
      ...(isAtt ? {} : { totalAmount: validatedTotal }),
      services: isAtt ? [] : normalizedServices,
      treatments: isAtt
        ? formData.treatments.map((t) => ({
            typeOfTreatment:
              t.typeOfTreatment || "Anti Termite Pre-construction Treatment",
            warrantyPeriod: t.warrantyPeriod || "",
            chemicalUsed: t.chemicalUsed || "",
            serviceCharges: t.serviceCharges || "",
            paymentBasis: t.paymentBasis || undefined,
          }))
        : [],
    };

    if (isAtt) {
      delete quotationData.totalAmount;
    }

    delete quotationData.customerMode;

    if (isManual) {
      delete quotationData.customer;
      quotationData.customerSnapshot = {
        fullName: (formData.customerSnapshot?.fullName || customerSearch || "").trim(),
        customerName: (formData.customerSnapshot?.fullName || customerSearch || "").trim(),
        companyName: (formData.customerSnapshot?.companyName || "").trim(),
        phone: (formData.customerSnapshot?.phone || "").trim(),
        email: (formData.customerSnapshot?.email || "").trim(),
        address: (formData.customerSnapshot?.address || formData.premises || "").trim(),
        contactPerson: (formData.customerSnapshot?.contactPerson || "").trim(),
        gstNumber: (formData.customerSnapshot?.gstNumber || "").trim(),
      };
    } else {
      delete quotationData.customerSnapshot;
    }

    try {
      if (initialQuotation?._id) {
        const updated = await dispatch(
          updateQuotation({
            id: initialQuotation._id,
            quotationData,
          }),
        ).unwrap();

        onUpdated?.(updated);
        handleClose();
        toast.success("Quotation updated successfully.");
      } else {
        const quotation = await dispatch(
          createQuotation(quotationData),
        ).unwrap();

        onCreated?.(quotation);
        handleClose();
        toast.success("Quotation created successfully.");
      }
    } catch (error) {
      const fallback = initialQuotation?._id
        ? "Failed to update quotation. Please try again."
        : "Failed to create quotation. Please try again.";
      const cleanMsg = getErrorMessage(error, fallback);
      setSubmitError(cleanMsg);
      toast.error(cleanMsg);
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-center items-start sm:items-center overflow-y-auto bg-black/40 backdrop-blur-sm p-4 sm:p-6 md:p-10">
      <div
        className={`bg-white rounded-xl w-full ${
          formData.quotationType === "ATT" ? "max-w-6xl" : "max-w-4xl"
        } p-6 max-h-[90vh] overflow-y-auto my-auto shadow-lg`}
      >
        <div className="mb-6 flex items-center justify-between">
          <h2 className="text-2xl font-bold">
            {initialQuotation ? "Edit Quotation" : "Create Quotation"}
          </h2>

          <button
            type="button"
            onClick={handleClose}
            className="text-xl text-gray-500 hover:text-gray-800"
            aria-label="Close"
          >
            &times;
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="grid gap-4 md:grid-cols-3">
            <div>
              <label className="mb-2 block font-medium text-sm">
                Quotation Type
              </label>
              <select
                name="quotationType"
                value={formData.quotationType || "PC"}
                onChange={handleChange}
                disabled={Boolean(initialQuotation)}
                className="w-full rounded-lg border p-3 bg-white outline-none focus:border-blue-600 text-sm"
              >
                <option value="PC">PC Quotation (Pest Control)</option>
                <option value="ATT">ATT Quotation (Anti-Termite)</option>
              </select>
            </div>

            <div>
              <label className="mb-2 block font-medium text-sm">
                Quotation Number
              </label>
              <input
                type="text"
                name="quotationNumber"
                value={
                  initialQuotation
                    ? formData.quotationNumber
                    : "Auto-generated on creation"
                }
                readOnly
                className="w-full rounded-lg border p-3 bg-slate-50 text-slate-500 font-mono text-sm cursor-not-allowed"
              />
            </div>

            <div>
              <label className="mb-2 block font-medium text-sm">
                Quotation Date
              </label>
              <input
                type="date"
                name="quotationDate"
                value={formData.quotationDate}
                onChange={handleChange}
                className="w-full rounded-lg border p-3 text-sm"
                required
              />
            </div>
          </div>

          {/* Customer Selection: Option A Select Existing Customer, Option B Manual Customer */}
          <div className="rounded-xl border border-slate-200 p-4 bg-slate-50/50 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <label className="font-semibold text-slate-800 text-sm">
                  Customer Information <span className="text-red-500">*</span>
                </label>
                {formData.customerMode === "existing" && formData.customer ? (
                  <span className="text-[11px] bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full font-semibold">
                    Registered CRM Customer
                  </span>
                ) : formData.customerMode === "manual" ? (
                  <span className="text-[11px] bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-full font-semibold">
                    Manual Entry (No CRM Record)
                  </span>
                ) : null}
              </div>

              {/* Mode Toggle Buttons */}
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-medium shadow-sm">
                <button
                  type="button"
                  onClick={() => {
                    setFormData((prev) => ({
                      ...prev,
                      customerMode: "existing",
                    }));
                  }}
                  className={`px-3 py-1 rounded-md transition cursor-pointer ${
                    formData.customerMode === "existing"
                      ? "bg-blue-600 text-white font-semibold shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Select Existing Customer
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFormData((prev) => ({
                      ...prev,
                      customer: "",
                      customerMode: "manual",
                      customerSnapshot: {
                        ...prev.customerSnapshot,
                        fullName: prev.customerSnapshot?.fullName || customerSearch || "",
                      },
                    }));
                  }}
                  className={`px-3 py-1 rounded-md transition cursor-pointer ${
                    formData.customerMode === "manual"
                      ? "bg-amber-600 text-white font-semibold shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Enter Manually
                </button>
              </div>
            </div>

            {formData.customerMode === "existing" ? (
              <div className="relative">
                <div className="relative">
                  <input
                    type="text"
                    value={customerSearch}
                    onChange={(event) => {
                      const val = event.target.value;
                      setCustomerSearch(val);
                      setFormData((current) => ({ ...current, customer: "" }));
                      setShowCustomers(val.trim() !== "");
                    }}
                    onFocus={() => {
                      if (!initialCustomer) setShowCustomers(true);
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white p-3 text-sm focus:border-blue-600 focus:outline-none"
                    placeholder="Search existing customer by name, job no, or phone..."
                    disabled={Boolean(initialCustomer)}
                    autoComplete="off"
                  />
                  {formData.customer && (
                    <button
                      type="button"
                      onClick={() => {
                        setFormData((prev) => ({ ...prev, customer: "" }));
                        setCustomerSearch("");
                        setShowCustomers(false);
                      }}
                      className="absolute right-3 top-3 text-xs text-red-600 hover:text-red-800 underline font-medium cursor-pointer"
                    >
                      Change
                    </button>
                  )}
                </div>

                {showCustomers && !initialCustomer && (
                  <div className="absolute z-30 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
                    {filteredCustomers.length > 0 ? (
                      filteredCustomers.map((customer) => (
                        <button
                          type="button"
                          key={customer._id}
                          onClick={() => {
                            setFormData((current) => ({
                              ...current,
                              customer: customer._id,
                              premises: current.premises || customer.address || "",
                              customerSnapshot: {
                                fullName: customer.fullName || "",
                                companyName: customer.companyName || "",
                                phone: customer.phone || "",
                                email: customer.email || "",
                                address: customer.address || "",
                                contactPerson: customer.contactPerson || "",
                                gstNumber: customer.gstNumber || "",
                              },
                            }));
                            setCustomerSearch(customer.fullName);
                            setShowCustomers(false);
                          }}
                          className="block w-full p-3 text-left hover:bg-slate-50 border-b border-slate-100 transition cursor-pointer"
                        >
                          <div className="flex justify-between items-center font-medium text-slate-800">
                            <span>{customer.fullName}</span>
                            <div className="flex items-center gap-1.5">
                              {customer.jobNo && (
                                <span className="text-xs font-mono font-bold bg-slate-100 text-slate-700 px-2 py-0.5 rounded">
                                  Job: {customer.jobNo}
                                </span>
                              )}
                              <span className="text-[10px] bg-emerald-50 text-emerald-700 border border-emerald-200 px-1.5 py-0.5 rounded">
                                CRM
                              </span>
                            </div>
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {customer.companyName ? `${customer.companyName} • ` : ""}
                            {customer.phone || "No phone"}
                          </div>
                        </button>
                      ))
                    ) : (
                      <div className="p-3 text-sm text-slate-500 border-b border-slate-100">
                        No registered customer matching "{customerSearch}"
                      </div>
                    )}

                    {customerSearch.trim() !== "" && (
                      <div
                        onClick={() => {
                          setFormData((current) => ({
                            ...current,
                            customer: "",
                            customerMode: "manual",
                            customerSnapshot: {
                              ...current.customerSnapshot,
                              fullName: customerSearch.trim(),
                            },
                          }));
                          setShowCustomers(false);
                        }}
                        className="p-3 bg-amber-50 hover:bg-amber-100 cursor-pointer text-amber-900 flex items-center justify-between transition border-t border-amber-100"
                      >
                        <div className="text-sm">
                          Use <strong className="font-semibold">"{customerSearch.trim()}"</strong> as manual customer
                        </div>
                        <span className="text-[10px] bg-amber-200 text-amber-800 px-2 py-0.5 rounded font-bold">
                          Manual Entry
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              /* Manual Customer Entry Fields */
              <div className="space-y-3 pt-1">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Customer / Company Name <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      name="fullName"
                      value={formData.customerSnapshot?.fullName || ""}
                      onChange={handleSnapshotChange}
                      placeholder="e.g. Acme Corp or John Doe"
                      className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm focus:border-blue-600 focus:outline-none"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Contact Person
                    </label>
                    <input
                      type="text"
                      name="contactPerson"
                      value={formData.customerSnapshot?.contactPerson || ""}
                      onChange={handleSnapshotChange}
                      placeholder="e.g. Mr. Sharma"
                      className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Phone Number
                    </label>
                    <input
                      type="text"
                      name="phone"
                      value={formData.customerSnapshot?.phone || ""}
                      onChange={handleSnapshotChange}
                      placeholder="Phone or mobile"
                      className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Email Address
                    </label>
                    <input
                      type="email"
                      name="email"
                      value={formData.customerSnapshot?.email || ""}
                      onChange={handleSnapshotChange}
                      placeholder="customer@example.com"
                      className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      GST Number
                    </label>
                    <input
                      type="text"
                      name="gstNumber"
                      value={formData.customerSnapshot?.gstNumber || ""}
                      onChange={handleSnapshotChange}
                      placeholder="e.g. 27AAAAA0000A1Z5"
                      className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Customer Address
                  </label>
                  <input
                    type="text"
                    name="address"
                    value={formData.customerSnapshot?.address || ""}
                    onChange={handleSnapshotChange}
                    placeholder="Customer billing or registered address"
                    className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>
            )}
          </div>

          {formData.quotationType === "ATT" && (
            <div>
              <label className="mb-2 block font-medium">Subject</label>
              <input
                type="text"
                name="subject"
                value={formData.subject}
                onChange={handleChange}
                className="w-full rounded-lg border p-3"
                placeholder="Subject line of quotation"
                required
              />
            </div>
          )}

          <div>
            <label className="mb-2 block font-medium">
              {formData.quotationType === "ATT"
                ? "Premise To Be Treated"
                : "Premises"}
            </label>
            <textarea
              rows="3"
              name="premises"
              value={formData.premises}
              onChange={handleChange}
              className="w-full rounded-lg border p-3"
              placeholder={
                formData.quotationType === "ATT"
                  ? "e.g. Maanicare System (India) Private Limited, JSW - Alibaugh - Raigad"
                  : "Address or description of the premises"
              }
              required
            />
          </div>

          {formData.quotationType === "ATT" && (
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="mb-2 block font-medium">Specification</label>
                <textarea
                  rows="3"
                  name="specification"
                  value={formData.specification}
                  onChange={handleChange}
                  className="w-full rounded-lg border p-3 text-sm"
                  placeholder="Specification of Anti-Termite Treatment"
                  required
                />
              </div>
              <div>
                <label className="mb-2 block font-medium">Equipment</label>
                <textarea
                  rows="3"
                  name="equipment"
                  value={formData.equipment}
                  onChange={handleChange}
                  className="w-full rounded-lg border p-3 text-sm"
                  placeholder="Equipment to be used"
                  required
                />
              </div>
            </div>
          )}

          {formData.quotationType === "ATT" ? (
            <div>
              <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <label className="font-medium text-slate-900">
                    Treatments & Chemicals
                  </label>
                  <p className="text-xs text-gray-500">
                    Add chemical options and service charges for Anti-Termite treatment
                  </p>
                </div>
                <button
                  type="button"
                  onClick={addTreatment}
                  className="self-start rounded-lg bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-700 transition hover:bg-blue-100 sm:self-auto whitespace-nowrap cursor-pointer"
                >
                  + Add Treatment Row
                </button>
              </div>

              <div className="space-y-3">
                {formData.treatments.map((treatment, index) => (
                  <div
                    key={index}
                    className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50/60 p-4 sm:grid-cols-2 lg:grid-cols-[minmax(160px,1.9fr)_minmax(118px,0.9fr)_minmax(145px,1.6fr)_minmax(130px,1.35fr)_minmax(138px,1.05fr)_auto] lg:items-end lg:gap-2.5"
                  >
                    <div className="flex min-w-0 flex-col sm:col-span-2 lg:col-span-1">
                      <label className="mb-1.5 block text-xs font-medium leading-4 text-gray-600 lg:whitespace-nowrap">
                        Type Of Treatment
                      </label>
                      <input
                        type="text"
                        name="typeOfTreatment"
                        value={treatment.typeOfTreatment}
                        title={treatment.typeOfTreatment}
                        onChange={(event) =>
                          handleTreatmentChange(index, event)
                        }
                        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                        placeholder="e.g. Anti Termite Pre-construction Treatment"
                        required
                      />
                    </div>

                    <div className="flex min-w-0 flex-col">
                      <label className="mb-1.5 block text-xs font-medium leading-4 text-gray-600 lg:whitespace-nowrap">
                        Period of Warranty
                      </label>
                      <input
                        type="text"
                        name="warrantyPeriod"
                        value={treatment.warrantyPeriod}
                        title={treatment.warrantyPeriod}
                        onChange={(event) =>
                          handleTreatmentChange(index, event)
                        }
                        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                        placeholder="e.g. 10 Years"
                        required
                      />
                    </div>

                    <div className="flex min-w-0 flex-col">
                      <label className="mb-1.5 block text-xs font-medium leading-4 text-gray-600 lg:whitespace-nowrap">
                        Chemical Used
                      </label>
                      <input
                        type="text"
                        name="chemicalUsed"
                        value={treatment.chemicalUsed}
                        title={treatment.chemicalUsed}
                        onChange={(event) =>
                          handleTreatmentChange(index, event)
                        }
                        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                        placeholder="e.g. Imidacloprid 30.5 % SC"
                        required
                      />
                    </div>

                    <div className="flex min-w-0 flex-col">
                      <label className="mb-1.5 block text-xs font-medium leading-4 text-gray-600 lg:whitespace-nowrap">
                        Service Charges
                      </label>
                      <input
                        type="text"
                        name="serviceCharges"
                        value={treatment.serviceCharges}
                        title={treatment.serviceCharges}
                        onChange={(event) =>
                          handleTreatmentChange(index, event)
                        }
                        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                        placeholder="e.g. Rs. 65/-- Per Sq. Mtr."
                        required
                      />
                    </div>

                    <div className="flex min-w-0 flex-col">
                      <label className="mb-1.5 block text-xs font-medium leading-4 text-gray-600 lg:whitespace-nowrap">
                        Payment Basis
                      </label>
                      <select
                        name="paymentBasis"
                        value={treatment.paymentBasis || ""}
                        onChange={(event) =>
                          handleTreatmentChange(index, event)
                        }
                        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-800 outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                      >
                        <option value="">Not Specified</option>
                        {PAYMENT_BASIS_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex justify-end sm:col-span-2 lg:col-span-1 lg:block">
                      <button
                        type="button"
                        onClick={() => removeTreatment(index)}
                        className="inline-flex h-10 items-center justify-center rounded-lg border border-red-200 px-3 text-sm font-medium text-red-600 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap cursor-pointer"
                        disabled={formData.treatments.length === 1}
                        aria-label={`Remove treatment ${index + 1}`}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div>
              <div className="mb-3 flex items-center justify-between">
                <label className="font-medium">Services</label>
                <button
                  type="button"
                  onClick={addService}
                  className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-medium hover:bg-slate-200"
                >
                  + Add Service
                </button>
              </div>

              <div className="space-y-3">
                {formData.services.map((service, index) => (
                  <div
                    key={index}
                    className="grid gap-3 rounded-lg border p-4 md:grid-cols-[1.4fr_1.4fr_1fr_0.9fr_1fr_auto]"
                  >
                    <div>
                      <label className="mb-1 block text-sm text-gray-600">
                        Service Name
                      </label>
                      <input
                        type="text"
                        name="serviceName"
                        value={service.serviceName}
                        onChange={(event) =>
                          handleServiceChange(index, event)
                        }
                        className="w-full rounded-lg border p-2"
                        required
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-sm text-gray-600">
                        Location to be Treated
                      </label>
                      <input
                        type="text"
                        name="location"
                        value={service.location || ""}
                        onChange={(event) =>
                          handleServiceChange(index, event)
                        }
                        placeholder="e.g. Virar West (Optional)"
                        className="w-full rounded-lg border p-2"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-sm text-gray-600">
                        Frequency
                      </label>
                      <input
                        type="text"
                        name="frequency"
                        value={service.frequency}
                        onChange={(event) =>
                          handleServiceChange(index, event)
                        }
                        className="w-full rounded-lg border p-2"
                        placeholder="e.g. Monthly"
                        required
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-sm text-gray-600">
                        Cost <span className="text-xs text-gray-400">(Optional)</span>
                      </label>
                      <input
                        type="number"
                        name="cost"
                        value={service.cost}
                        onChange={(event) =>
                          handleServiceChange(index, event)
                        }
                        className="w-full rounded-lg border p-2"
                        min="0"
                        step="0.01"
                        placeholder="Optional"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-sm text-gray-600">
                        Payment Basis
                      </label>
                      <select
                        name="paymentBasis"
                        value={service.paymentBasis || ""}
                        onChange={(event) =>
                          handleServiceChange(index, event)
                        }
                        className="w-full rounded-lg border p-2 bg-white"
                      >
                        <option value="">Select Basis</option>
                        {PAYMENT_BASIS_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <button
                      type="button"
                      onClick={() => removeService(index)}
                      className="self-end rounded-lg px-3 py-2 text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
                      disabled={formData.services.length === 1}
                      aria-label={`Remove service ${index + 1}`}
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div
            className={`grid gap-4 ${formData.quotationType === "ATT" ? "md:grid-cols-2" : "md:grid-cols-3"}`}
          >
            <div>
              <label className="mb-2 block font-medium">Payment Term</label>
              <input
                type="text"
                name="paymentTerm"
                value={formData.paymentTerm}
                onChange={handleChange}
                className="w-full rounded-lg border p-3"
              />
            </div>

            {formData.quotationType === "PC" && (
              <div>
                <label className="mb-2 block font-medium">Billing Term</label>
                <input
                  type="text"
                  name="billingTerm"
                  value={formData.billingTerm}
                  onChange={handleChange}
                  className="w-full rounded-lg border p-3"
                />
              </div>
            )}

            <div>
              <label className="mb-2 block font-medium">Status</label>
              <select
                name="status"
                value={formData.status}
                onChange={handleChange}
                className="w-full rounded-lg border p-3"
              >
                <option value="Draft">Draft</option>
                <option value="Sent">Sent</option>
                <option value="Accepted">Accepted</option>
                <option value="Rejected">Rejected</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-2 block font-medium">Notes</label>
            <textarea
              rows="4"
              name="notes"
              value={formData.notes}
              onChange={handleChange}
              className="w-full rounded-lg border p-3"
            />
          </div>

          {formData.quotationType === "PC" ? (
            <div className="space-y-3 rounded-lg border border-blue-200 bg-blue-50/40 p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div className="w-full sm:max-w-xs">
                  <label
                    htmlFor="totalAmount"
                    className="mb-1.5 block text-sm font-semibold text-slate-800"
                  >
                    Total Quotation Amount (₹) <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="totalAmount"
                    type="number"
                    name="totalAmount"
                    value={formData.totalAmount}
                    onChange={handleChange}
                    onBlur={() => {
                      const check = validateTotalQuotationAmount(formData.totalAmount);
                      setTotalAmountError(check.valid ? "" : check.message);
                    }}
                    min="0.01"
                    step="0.01"
                    placeholder="Enter overall quotation amount"
                    className={`w-full rounded-lg border bg-white p-2.5 text-base font-semibold outline-none focus:ring-2 ${
                      totalAmountError
                        ? "border-red-400 focus:border-red-500 focus:ring-red-100"
                        : "border-slate-300 focus:border-blue-600 focus:ring-blue-100"
                    }`}
                    required
                  />
                  {totalAmountError && (
                    <p className="mt-1 text-xs font-medium text-red-600">
                      {totalAmountError}
                    </p>
                  )}
                  <p className="mt-1 text-xs text-slate-500">
                    Entered manually as the authoritative quotation total. Individual service costs are optional.
                  </p>
                </div>

                <div className="text-left sm:text-right">
                  <div className="text-sm text-gray-500">
                    {formData.services.length} service
                    {formData.services.length === 1 ? "" : "s"}
                  </div>
                  <div className="mt-1 text-lg font-bold text-slate-900">
                    Total Quotation Amount:{" "}
                    {displayedTotalAmount !== null
                      ? `₹${displayedTotalAmount.toLocaleString("en-IN", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}`
                      : "—"}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-lg bg-blue-50/60 border border-blue-100 p-4">
              <div className="text-sm font-semibold text-blue-900">
                Anti-Termite Quotation Summary
              </div>
              <div className="mt-1 text-xs text-blue-700">
                {formData.treatments.length} treatment option
                {formData.treatments.length === 1 ? "" : "s"} configured. Rates are exclusive of GST.
              </div>
            </div>
          )}

          {submitError && (
            <div className="rounded-lg bg-red-50 p-3 text-red-700">
              {submitError}
            </div>
          )}

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={handleClose}
              className="rounded-lg border px-4 py-2"
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-blue-600 px-4 py-2 text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
              disabled={
                submitting ||
                (formData.customerMode === "existing" && !formData.customer) ||
                (formData.customerMode === "manual" &&
                  !(formData.customerSnapshot?.fullName || customerSearch).trim())
              }
            >
              {submitting
                ? initialQuotation
                  ? "Saving..."
                  : "Creating..."
                : initialQuotation
                  ? "Save Changes"
                  : "Create Quotation"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}

export default CreateQuotationModal;
