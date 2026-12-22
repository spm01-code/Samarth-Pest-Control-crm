import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDispatch } from "react-redux";
import { generateNextInvoice } from "../slices/invoiceSlice";
import { fetchInvoiceByIdAPI } from "../API/invoiceAPI";
import { executeWithFreshToken } from "../utils/withFreshToken";
import { useScrollLock } from "../hooks/useScrollLock";
import { toast } from "../utils/toast";
import { getErrorMessage } from "../utils/errorHandler";
import {
  formatDateForInput,
  formatDateOnly as formatDate,
} from "../utils/dateUtils";

const roundCurrency = (val) =>
  Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;

const CURRENCY_REGEX = /^\d+(\.\d{1,2})?$/;

const numberToWords = (amount) => {
  const ones = [
    "",
    "One",
    "Two",
    "Three",
    "Four",
    "Five",
    "Six",
    "Seven",
    "Eight",
    "Nine",
    "Ten",
    "Eleven",
    "Twelve",
    "Thirteen",
    "Fourteen",
    "Fifteen",
    "Sixteen",
    "Seventeen",
    "Eighteen",
    "Nineteen",
  ];
  const tens = [
    "",
    "",
    "Twenty",
    "Thirty",
    "Forty",
    "Fifty",
    "Sixty",
    "Seventy",
    "Eighty",
    "Ninety",
  ];
  const convertBelowHundred = (n) => {
    if (n < 20) return ones[n];
    return `${tens[Math.floor(n / 10)]} ${ones[n % 10]}`.trim();
  };
  const convertBelowThousand = (n) => {
    const hundred = Math.floor(n / 100);
    const rest = n % 100;
    if (hundred && rest) {
      return `${ones[hundred]} Hundred ${convertBelowHundred(rest)}`;
    }
    if (hundred) return `${ones[hundred]} Hundred`;
    return convertBelowHundred(rest);
  };
  const convertInteger = (n) => {
    if (n === 0) return "";
    const crore = Math.floor(n / 10000000);
    const lakh = Math.floor((n % 10000000) / 100000);
    const thousand = Math.floor((n % 100000) / 1000);
    const rest = n % 1000;
    let words = "";
    if (crore) {
      words += `${crore >= 1000 ? convertInteger(crore) : convertBelowThousand(crore)} Crore `;
    }
    if (lakh) words += `${convertBelowThousand(lakh)} Lakh `;
    if (thousand) words += `${convertBelowThousand(thousand)} Thousand `;
    if (rest) words += convertBelowThousand(rest);
    return words.trim();
  };
  const numeric = Number(amount);
  if (!Number.isFinite(numeric) || numeric <= 0) return "Zero";
  const rounded = Math.round((numeric + Number.EPSILON) * 100) / 100;
  let rupees = Math.floor(rounded);
  let paise = Math.round((rounded - rupees) * 100);
  if (paise === 100) {
    rupees += 1;
    paise = 0;
  }
  const rupeeWords = rupees > 0 ? convertInteger(rupees) : "Zero";
  if (paise > 0) {
    return `${rupeeWords} And Paisa ${convertBelowHundred(paise)}`;
  }
  return rupeeWords;
};

const resolveStoredRate = (invoice, pctField, amtField) => {
  const pct = Number(invoice?.tax?.[pctField] || 0);
  if (Number.isFinite(pct) && pct > 0) return pct;
  const amt = Number(invoice?.tax?.[amtField] || 0);
  const sub = Number(invoice?.subtotal || 0);
  if (Number.isFinite(amt) && amt > 0 && Number.isFinite(sub) && sub > 0) {
    return roundCurrency((amt / sub) * 100);
  }
  return 0;
};

const computeTotals = ({
  subtotal,
  invoiceType,
  taxMode,
  cgstPercentage,
  sgstPercentage,
  igstPercentage,
}) => {
  const rawSub =
    subtotal === "" || subtotal === null || subtotal === undefined
      ? NaN
      : Number(subtotal);
  const isValidSubtotal = Number.isFinite(rawSub) && rawSub >= 0;
  const safeSubtotal = isValidSubtotal ? roundCurrency(rawSub) : 0;

  const isGst = invoiceType === "GST";
  const isInter = isGst && taxMode === "INTER_STATE";

  const cgstRate =
    isGst && !isInter ? Math.max(0, Number(cgstPercentage || 0)) : 0;
  const sgstRate =
    isGst && !isInter ? Math.max(0, Number(sgstPercentage || 0)) : 0;
  const igstRate = isGst && isInter ? Math.max(0, Number(igstPercentage || 0)) : 0;

  const cgstAmount = roundCurrency((safeSubtotal * cgstRate) / 100);
  const sgstAmount = roundCurrency((safeSubtotal * sgstRate) / 100);
  const igstAmount = roundCurrency((safeSubtotal * igstRate) / 100);
  const totalTax = roundCurrency(cgstAmount + sgstAmount + igstAmount);
  const totalAmount = roundCurrency(safeSubtotal + totalTax);

  return {
    isValidSubtotal,
    safeSubtotal,
    cgstRate,
    sgstRate,
    igstRate,
    cgstAmount,
    sgstAmount,
    igstAmount,
    totalTax,
    totalAmount,
  };
};

const formatCurrency = (val) =>
  Number(val || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const buildInitialForm = (invoice) => {
  const cgstPercentage = resolveStoredRate(
    invoice,
    "cgstPercentage",
    "cgstAmount",
  );
  const sgstPercentage = resolveStoredRate(
    invoice,
    "sgstPercentage",
    "sgstAmount",
  );
  const igstPercentage = resolveStoredRate(
    invoice,
    "igstPercentage",
    "igstAmount",
  );
  const hasIgst =
    igstPercentage > 0 || Number(invoice?.tax?.igstAmount || 0) > 0;
  const initialSubtotal =
    invoice?.subtotal !== undefined && invoice?.subtotal !== null
      ? invoice.subtotal
      : 0;
  const totalPreview = computeTotals({
    subtotal: initialSubtotal,
    invoiceType: invoice?.invoiceType || "GST",
    taxMode: hasIgst ? "INTER_STATE" : "INTRA_STATE",
    cgstPercentage,
    sgstPercentage,
    igstPercentage,
  });

  const linkedServices = Array.isArray(invoice?.services)
    ? invoice.services.map((s) =>
        typeof s === "object" && s?._id
          ? {
              _id: s._id,
              serviceName: s.serviceName || "Service",
              desc: s.desc || "",
              amount: s.amount ?? null,
            }
          : {
              _id: String(s),
              serviceName: "Linked Service",
              desc: "",
              amount: null,
            },
      )
    : [];

  const customServices = Array.isArray(invoice?.customServices)
    ? invoice.customServices.map((cs) => ({
        serviceName: cs.serviceName || "",
        desc: cs.desc || "",
        amount:
          cs.amount !== undefined && cs.amount !== null ? String(cs.amount) : "",
        serviceDate: formatDateForInput(cs.serviceDate || invoice?.invoiceDate),
      }))
    : [];

  return {
    invoiceDate: formatDateForInput(invoice?.invoiceDate),
    dueDate: formatDateForInput(invoice?.dueDate),
    invoiceType: invoice?.invoiceType || "GST",
    taxMode: hasIgst ? "INTER_STATE" : "INTRA_STATE",
    subtotal: String(initialSubtotal),
    cgstPercentage,
    sgstPercentage,
    igstPercentage,
    workOrderNumber: invoice?.workOrderNumber || "",
    workOrderDate: formatDateForInput(invoice?.workOrderDate),
    gstNumber:
      invoice?.gstNumber || invoice?.customerSnapshot?.gstNumber || "",
    billingPeriod: invoice?.billingPeriod || "",
    contractPeriod: invoice?.contractPeriod || "",
    premisesTreated: invoice?.premisesTreated || "",
    treatmentType: invoice?.treatmentType || "",
    hsnCode: invoice?.hsnCode || "",
    sacCode: invoice?.sacCode || "",
    particulars:
      invoice?.particulars ||
      "Being Charges for pest management service rendered as details mentioned below.",
    notes: invoice?.notes || "",
    amountInWords: `Rupees ${numberToWords(totalPreview.totalAmount)} Only`,
    linkedServices,
    customServices,
  };
};

const createRequestId = () =>
  `gen-inv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

function GenerateNextInvoiceModal({
  isOpen,
  onClose,
  sourceInvoice,
  onGenerated,
}) {
  useScrollLock(isOpen);
  const dispatch = useDispatch();

  const [hydratedSource, setHydratedSource] = useState(sourceInvoice);
  const [formData, setFormData] = useState(() => buildInitialForm(sourceInvoice));
  const [isAmountInWordsManual, setIsAmountInWordsManual] = useState(false);
  const isAmountInWordsManualRef = useRef(false);
  const dirtyFieldsRef = useRef(new Set());
  const [isLoadingSource, setIsLoadingSource] = useState(
    Boolean(isOpen && sourceInvoice?._id),
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [clientRequestId] = useState(createRequestId);

  // Refresh full source invoice details from server when opened so nested refs & tax details are always complete.
  // Never overwrite fields the user has already edited while the request was in flight (BUG-01).
  useEffect(() => {
    if (!isOpen || !sourceInvoice?._id) return;
    let active = true;
    executeWithFreshToken((freshToken) =>
      fetchInvoiceByIdAPI(sourceInvoice._id, freshToken),
    )
      .then((res) => {
        if (!active || !res?.invoice) return;
        const fresh = buildInitialForm(res.invoice);
        setHydratedSource(res.invoice);
        setFormData((prev) => {
          const dirty = dirtyFieldsRef.current;
          const merged = { ...prev };
          for (const key of Object.keys(fresh)) {
            if (key === "amountInWords") continue;
            if (!dirty.has(key)) {
              merged[key] = fresh[key];
            }
          }
          if (!isAmountInWordsManualRef.current) {
            const nextSummary = computeTotals(merged);
            merged.amountInWords = `Rupees ${numberToWords(nextSummary.totalAmount)} Only`;
          }
          return merged;
        });
        setIsLoadingSource(false);
      })
      .catch(() => {
        if (active) setIsLoadingSource(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, sourceInvoice?._id]);

  const activeSource = hydratedSource || sourceInvoice;
  const isSourceCancelled =
    activeSource?.status === "Cancelled" ||
    activeSource?.paymentStatus === "Cancelled";
  const isPackageInvoice = Boolean(activeSource?.isPackageInvoice);
  const summary = useMemo(() => computeTotals(formData), [formData]);

  const customItemsTotal = useMemo(
    () =>
      roundCurrency(
        (formData.customServices || []).reduce(
          (sum, cs) => sum + (Number(cs.amount) || 0),
          0,
        ),
      ),
    [formData.customServices],
  );

  const applyDerivedWords = (nextData, forceAuto = false) => {
    const nextSummary = computeTotals(nextData);
    if (!isAmountInWordsManual || forceAuto) {
      return {
        ...nextData,
        amountInWords: `Rupees ${numberToWords(nextSummary.totalAmount)} Only`,
      };
    }
    return nextData;
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setSubmitError("");
    dirtyFieldsRef.current.add(name);

    if (name === "amountInWords") {
      const isManual = value.trim() !== "";
      isAmountInWordsManualRef.current = isManual;
      setIsAmountInWordsManual(isManual);
      setFormData((prev) => ({ ...prev, amountInWords: value }));
      return;
    }

    const amountAffecting = new Set([
      "subtotal",
      "invoiceType",
      "cgstPercentage",
      "sgstPercentage",
      "igstPercentage",
    ]);

    setFormData((prev) => {
      const next = { ...prev, [name]: value };
      // When switching from NON_GST to GST, keep existing rates explicit so backend won't inherit stale DB values
      if (name === "invoiceType" && value === "GST" && prev.invoiceType === "NON_GST") {
        dirtyFieldsRef.current.add("taxMode");
        dirtyFieldsRef.current.add("cgstPercentage");
        dirtyFieldsRef.current.add("sgstPercentage");
        dirtyFieldsRef.current.add("igstPercentage");
      }
      return amountAffecting.has(name) ? applyDerivedWords(next) : next;
    });
  };

  const handleTaxModeChange = (mode) => {
    setSubmitError("");
    dirtyFieldsRef.current.add("taxMode");
    dirtyFieldsRef.current.add("cgstPercentage");
    dirtyFieldsRef.current.add("sgstPercentage");
    dirtyFieldsRef.current.add("igstPercentage");
    if (mode === "INTER_STATE") {
      const combinedRate =
        Number(formData.cgstPercentage || 0) +
        Number(formData.sgstPercentage || 0);
      setFormData((prev) =>
        applyDerivedWords({
          ...prev,
          taxMode: "INTER_STATE",
          igstPercentage: combinedRate > 0 ? combinedRate : 18,
          cgstPercentage: 0,
          sgstPercentage: 0,
        }),
      );
    } else {
      const igst = Number(formData.igstPercentage || 0);
      const splitRate = igst > 0 ? Number((igst / 2).toFixed(2)) : 9;
      setFormData((prev) =>
        applyDerivedWords({
          ...prev,
          taxMode: "INTRA_STATE",
          cgstPercentage: splitRate,
          sgstPercentage: splitRate,
          igstPercentage: 0,
        }),
      );
    }
  };

  const handleRemoveLinkedService = (serviceId) => {
    dirtyFieldsRef.current.add("linkedServices");
    setFormData((prev) => ({
      ...prev,
      linkedServices: prev.linkedServices.filter(
        (s) => String(s._id) !== String(serviceId),
      ),
    }));
  };

  const handleAddCustomService = () => {
    dirtyFieldsRef.current.add("customServices");
    setFormData((prev) => ({
      ...prev,
      customServices: [
        ...prev.customServices,
        {
          serviceName: "",
          desc: "",
          amount: "",
          serviceDate: prev.invoiceDate || "",
        },
      ],
    }));
  };

  const handleCustomServiceChange = (index, field, value) => {
    setSubmitError("");
    dirtyFieldsRef.current.add("customServices");
    setFormData((prev) => ({
      ...prev,
      customServices: prev.customServices.map((item, idx) =>
        idx === index ? { ...item, [field]: value } : item,
      ),
    }));
  };

  const handleRemoveCustomService = (index) => {
    dirtyFieldsRef.current.add("customServices");
    setFormData((prev) => ({
      ...prev,
      customServices: prev.customServices.filter((_, idx) => idx !== index),
    }));
  };

  const handleApplyCustomItemsTotal = () => {
    dirtyFieldsRef.current.add("subtotal");
    setFormData((prev) =>
      applyDerivedWords({
        ...prev,
        subtotal: String(customItemsTotal),
      }),
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting || isLoadingSource) return;
    setSubmitError("");

    if (isSourceCancelled) {
      const msg = "Cannot generate a new invoice from a cancelled invoice.";
      setSubmitError(msg);
      toast.error(msg);
      return;
    }

    if (!formData.invoiceDate) {
      const msg = "Invoice Date is required.";
      setSubmitError(msg);
      toast.error(msg);
      return;
    }

    if (!formData.dueDate) {
      const msg = "Due Date is required.";
      setSubmitError(msg);
      toast.error(msg);
      return;
    }

    if (formData.dueDate < formData.invoiceDate) {
      const msg = "Due Date cannot be earlier than Invoice Date.";
      setSubmitError(msg);
      toast.error(msg);
      return;
    }

    const subStr = String(formData.subtotal ?? "").trim();
    if (subStr === "" || !CURRENCY_REGEX.test(subStr) || !summary.isValidSubtotal) {
      const msg =
        "Please enter a valid non-negative subtotal amount (up to 2 decimal places, no scientific notation).";
      setSubmitError(msg);
      toast.error(msg);
      return;
    }

    if (formData.invoiceType === "GST") {
      const rates =
        formData.taxMode === "INTER_STATE"
          ? [formData.igstPercentage]
          : [formData.cgstPercentage, formData.sgstPercentage];
      for (const r of rates) {
        const rateStr = String(r ?? "").trim();
        const parsedRate = Number(rateStr);
        if (
          rateStr === "" ||
          !CURRENCY_REGEX.test(rateStr) ||
          !Number.isFinite(parsedRate) ||
          parsedRate < 0 ||
          parsedRate > 100
        ) {
          const msg =
            "Tax percentages must be valid numbers between 0 and 100 (up to 2 decimal places).";
          setSubmitError(msg);
          toast.error(msg);
          return;
        }
      }
    }

    if (!isPackageInvoice) {
      for (let i = 0; i < formData.customServices.length; i++) {
        const cs = formData.customServices[i];
        if (!String(cs.serviceName || "").trim()) {
          const msg = `Custom line item #${i + 1} name is required.`;
          setSubmitError(msg);
          toast.error(msg);
          return;
        }
        const amtStr = String(cs.amount ?? "").trim();
        const amt = Number(amtStr);
        if (
          amtStr === "" ||
          !CURRENCY_REGEX.test(amtStr) ||
          !Number.isFinite(amt) ||
          amt < 0
        ) {
          const msg = `Custom line item #${i + 1} amount must be a valid non-negative number (up to 2 decimal places).`;
          setSubmitError(msg);
          toast.error(msg);
          return;
        }
      }
    }

    const isNonGst = formData.invoiceType === "NON_GST";
    const payload = {
      invoiceDate: formData.invoiceDate,
      dueDate: formData.dueDate,
      invoiceType: formData.invoiceType,
      subtotal: summary.safeSubtotal,
      ...(isNonGst
        ? { cgstPercentage: 0, sgstPercentage: 0, igstPercentage: 0 }
        : formData.taxMode === "INTER_STATE"
          ? {
              cgstPercentage: 0,
              sgstPercentage: 0,
              igstPercentage: Number(formData.igstPercentage || 0),
            }
          : {
              cgstPercentage: Number(formData.cgstPercentage || 0),
              sgstPercentage: Number(formData.sgstPercentage || 0),
              igstPercentage: 0,
            }),
      workOrderNumber: formData.workOrderNumber,
      workOrderDate: formData.workOrderDate || null,
      gstNumber: isNonGst ? "" : formData.gstNumber,
      billingPeriod: formData.billingPeriod,
      contractPeriod: formData.contractPeriod,
      premisesTreated: formData.premisesTreated,
      treatmentType: formData.treatmentType,
      hsnCode: isNonGst ? "" : formData.hsnCode,
      sacCode: isNonGst ? "" : formData.sacCode,
      particulars: formData.particulars,
      notes: formData.notes,
      amountInWords: formData.amountInWords,
      clientRequestId,
      ...(isPackageInvoice
        ? {}
        : {
            services: formData.linkedServices.map((s) => s._id),
            customServices: formData.customServices.map((cs) => ({
              serviceName: cs.serviceName.trim(),
              desc: String(cs.desc || "").trim(),
              amount: roundCurrency(cs.amount),
              serviceDate: cs.serviceDate || formData.invoiceDate,
            })),
          }),
    };

    try {
      setIsSubmitting(true);
      const res = await dispatch(
        generateNextInvoice({
          sourceInvoiceId: activeSource._id,
          payload,
        }),
      ).unwrap();

      const created = res?.invoice;
      toast.success(
        `Invoice ${created?.invoiceNumber || ""} generated successfully.`,
      );
      onGenerated?.(created);
      onClose();
    } catch (error) {
      const msg = getErrorMessage(
        error,
        "Failed to generate next invoice. Please try again.",
      );
      setSubmitError(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen || !activeSource) return null;

  const snap = activeSource.customerSnapshot || {};
  const customerName =
    snap.fullName ||
    activeSource.customer?.fullName ||
    snap.companyName ||
    activeSource.customer?.companyName ||
    "Customer";

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Generate Next Invoice"
      className="fixed inset-0 z-50 flex items-start sm:items-center justify-center overflow-y-auto bg-black/50 backdrop-blur-sm p-4 sm:p-6 md:p-8"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onClose();
      }}
    >
      <div
        className="w-full max-w-5xl rounded-2xl bg-white shadow-2xl max-h-[92vh] flex flex-col overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Fixed Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-white shrink-0">
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              Generate Next Invoice
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Review and edit copied invoice details before generating a new independent invoice.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close generate next invoice dialog"
            className="text-2xl leading-none text-slate-400 hover:text-slate-700 px-1 cursor-pointer disabled:opacity-40"
          >
            &times;
          </button>
        </div>

        {/* Form */}
        <form
          onSubmit={handleSubmit}
          className="flex flex-col flex-1 min-h-0 overflow-hidden"
        >
          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
            {/* Source Invoice Reference Banner */}
            <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <span className="text-xs font-bold uppercase tracking-wide text-blue-800">
                  Generating new invoice from:{" "}
                  <span className="font-mono bg-white border border-blue-200 px-2 py-0.5 rounded text-blue-900">
                    {activeSource.invoiceNumber}
                  </span>
                </span>
                <span className="text-[11px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                  Starts as Unpaid (₹0 Paid)
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-slate-700">
                <div>
                  <span className="text-slate-500">Customer:</span>{" "}
                  <strong className="text-slate-900">{customerName}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Original Amount:</span>{" "}
                  <strong className="text-slate-900">
                    ₹{formatCurrency(activeSource.totalAmount)}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">Original Date:</span>{" "}
                  <strong className="text-slate-900">
                    {formatDate(activeSource.invoiceDate)}
                  </strong>
                </div>
              </div>
              {isLoadingSource && (
                <p className="text-xs text-blue-700 mt-2">
                  Refreshing source invoice details...
                </p>
              )}
            </div>

            {isSourceCancelled && (
              <div className="rounded-xl border border-red-300 bg-red-50 p-3.5 text-sm font-medium text-red-800">
                Cannot generate a new invoice from a cancelled invoice. Please choose an active invoice instead.
              </div>
            )}

            {isPackageInvoice && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3.5 text-xs text-indigo-900">
                <strong>
                  Package Invoice (
                  {activeSource.packageSnapshot?.packageName ||
                    activeSource.packageSnapshot?.packageReference ||
                    "Consolidated"}
                  ):
                </strong>{" "}
                Package snapshot details are preserved on the new invoice without modifying or duplicating package/service records.
              </div>
            )}

            {/* Mandatory Dates & Invoice Type */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label
                  htmlFor="gen-invoiceDate"
                  className="block mb-1.5 text-sm font-medium text-slate-700"
                >
                  Invoice Date <span className="text-red-500">*</span>
                </label>
                <input
                  id="gen-invoiceDate"
                  type="date"
                  name="invoiceDate"
                  value={formData.invoiceDate}
                  onChange={handleChange}
                  required
                  className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                />
              </div>

              <div>
                <label
                  htmlFor="gen-dueDate"
                  className="block mb-1.5 text-sm font-medium text-slate-700"
                >
                  Due Date <span className="text-red-500">*</span>
                </label>
                <input
                  id="gen-dueDate"
                  type="date"
                  name="dueDate"
                  value={formData.dueDate}
                  onChange={handleChange}
                  min={formData.invoiceDate || undefined}
                  required
                  className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                />
              </div>

              <div>
                <label
                  htmlFor="gen-invoiceType"
                  className="block mb-1.5 text-sm font-medium text-slate-700"
                >
                  Invoice Type
                </label>
                <select
                  id="gen-invoiceType"
                  name="invoiceType"
                  value={formData.invoiceType}
                  onChange={handleChange}
                  className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                >
                  <option value="GST">GST Invoice</option>
                  <option value="NON_GST">Without GST</option>
                </select>
              </div>
            </div>

            {/* Preserved Historical Customer Snapshot */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                  Customer &amp; Billing Information (Copied Snapshot)
                </h3>
                <span className="text-[11px] text-slate-500">
                  Preserved from source invoice
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 text-xs text-slate-700">
                <div>
                  <span className="text-slate-500">Name:</span>{" "}
                  <strong className="text-slate-900">{customerName}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Company:</span>{" "}
                  <span className="font-medium">
                    {snap.companyName || activeSource.customer?.companyName || "-"}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Phone:</span>{" "}
                  <span className="font-medium">
                    {snap.phone || activeSource.customer?.phone || "-"}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Email:</span>{" "}
                  <span className="font-medium">
                    {snap.email || activeSource.customer?.email || "-"}
                  </span>
                </div>
                <div className="sm:col-span-2">
                  <span className="text-slate-500">Address:</span>{" "}
                  <span className="font-medium">
                    {snap.address || activeSource.customer?.address || "-"}
                  </span>
                </div>
              </div>
            </div>

            {/* Subtotal & GST Section */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
                <div>
                  <label
                    htmlFor="gen-subtotal"
                    className="block mb-1.5 text-sm font-semibold text-slate-800"
                  >
                    {formData.invoiceType === "GST"
                      ? "Taxable Amount / Subtotal (₹)"
                      : "Invoice Amount (₹)"}{" "}
                    <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="gen-subtotal"
                    type="number"
                    name="subtotal"
                    min="0"
                    step="0.01"
                    value={formData.subtotal}
                    onChange={handleChange}
                    required
                    className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-base font-bold text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Original pre-tax subtotal: ₹
                    {formatCurrency(activeSource.subtotal ?? 0)}. GST recalculates automatically.
                  </p>
                </div>

                {formData.invoiceType === "GST" && (
                  <div className="space-y-2">
                    <span className="block text-xs font-semibold text-slate-700">
                      GST Tax Mode
                    </span>
                    <div className="inline-flex rounded-lg border border-slate-300 bg-white p-1">
                      <button
                        type="button"
                        onClick={() => handleTaxModeChange("INTRA_STATE")}
                        className={`rounded-md px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                          formData.taxMode !== "INTER_STATE"
                            ? "bg-blue-600 text-white"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        Intra-State (CGST + SGST)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTaxModeChange("INTER_STATE")}
                        className={`rounded-md px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                          formData.taxMode === "INTER_STATE"
                            ? "bg-blue-600 text-white"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        Inter-State (IGST)
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {formData.invoiceType === "GST" && (
                formData.taxMode === "INTER_STATE" ? (
                  <div className="max-w-xs">
                    <label className="block mb-1 text-xs font-medium text-slate-700">
                      IGST %
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      name="igstPercentage"
                      value={formData.igstPercentage}
                      onChange={handleChange}
                      className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                    />
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-md">
                    <div>
                      <label className="block mb-1 text-xs font-medium text-slate-700">
                        CGST %
                      </label>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        name="cgstPercentage"
                        value={formData.cgstPercentage}
                        onChange={handleChange}
                        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block mb-1 text-xs font-medium text-slate-700">
                        SGST %
                      </label>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        name="sgstPercentage"
                        value={formData.sgstPercentage}
                        onChange={handleChange}
                        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                      />
                    </div>
                  </div>
                )
              )}

              {/* Live Calculation Summary */}
              <div className="rounded-lg border border-slate-200 bg-white p-3.5 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                <div>
                  <p className="text-slate-500">Subtotal</p>
                  <p className="font-bold text-slate-900 mt-0.5">
                    ₹{formatCurrency(summary.safeSubtotal)}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Total Tax</p>
                  <p className="font-bold text-slate-900 mt-0.5">
                    ₹{formatCurrency(summary.totalTax)}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Grand Total</p>
                  <p className="font-bold text-blue-700 text-sm mt-0.5">
                    ₹{formatCurrency(summary.totalAmount)}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Amount Paid</p>
                  <p className="font-bold text-emerald-700 mt-0.5">₹0.00</p>
                </div>
                <div>
                  <p className="text-slate-500">Balance Due</p>
                  <p className="font-bold text-red-600 mt-0.5">
                    ₹{formatCurrency(summary.totalAmount)}
                  </p>
                </div>
              </div>
              {formData.invoiceType === "GST" && (
                <div className="text-[11px] text-slate-600 flex flex-wrap gap-4">
                  {formData.taxMode === "INTER_STATE" ? (
                    <span>
                      IGST ({summary.igstRate}%): ₹
                      {formatCurrency(summary.igstAmount)}
                    </span>
                  ) : (
                    <>
                      <span>
                        CGST ({summary.cgstRate}%): ₹
                        {formatCurrency(summary.cgstAmount)}
                      </span>
                      <span>
                        SGST ({summary.sgstRate}%): ₹
                        {formatCurrency(summary.sgstAmount)}
                      </span>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Services / Line Items */}
            {isPackageInvoice ? (
              <div className="rounded-xl border border-indigo-200 bg-white p-4 space-y-2">
                <h3 className="text-sm font-semibold text-slate-800">
                  Included Package Services (Preserved Snapshot)
                </h3>
                {Array.isArray(activeSource.packageSnapshot?.services) &&
                activeSource.packageSnapshot.services.length > 0 ? (
                  <ul className="divide-y divide-slate-100 text-xs">
                    {activeSource.packageSnapshot.services.map((ps, idx) => (
                      <li
                        key={ps.serviceId || idx}
                        className="py-2 flex items-center justify-between gap-2"
                      >
                        <div>
                          <span className="font-semibold text-slate-900">
                            {ps.serviceName}
                          </span>
                          {ps.frequency && (
                            <span className="ml-2 rounded bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 capitalize">
                              {ps.frequency}
                            </span>
                          )}
                          {ps.desc && (
                            <p className="text-slate-500 mt-0.5">{ps.desc}</p>
                          )}
                        </div>
                        <span className="text-slate-400 italic whitespace-nowrap">
                          Included in package
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-500">
                    Consolidated package snapshot preserved.
                  </p>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-800">
                    Services &amp; Line Items
                  </h3>
                  <button
                    type="button"
                    onClick={handleAddCustomService}
                    className="rounded-lg bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition cursor-pointer"
                  >
                    + Add Line Item
                  </button>
                </div>

                {formData.linkedServices.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-slate-500">
                      Copied CRM Service References (source records are not modified):
                    </p>
                    <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                      {formData.linkedServices.map((srv) => (
                        <div
                          key={srv._id}
                          className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-800 truncate">
                              {srv.serviceName}
                            </p>
                            {srv.desc && (
                              <p className="text-slate-500 truncate">{srv.desc}</p>
                            )}
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            {srv.amount !== null && srv.amount !== undefined && (
                              <span className="font-medium text-slate-700">
                                ₹{formatCurrency(srv.amount)}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => handleRemoveLinkedService(srv._id)}
                              className="text-red-600 hover:text-red-800 font-medium cursor-pointer"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {formData.customServices.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-medium text-slate-500">
                        Custom Line Items:
                      </p>
                      {customItemsTotal !== summary.safeSubtotal && (
                        <button
                          type="button"
                          onClick={handleApplyCustomItemsTotal}
                          className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                        >
                          Set Subtotal to Custom Items Total (₹
                          {formatCurrency(customItemsTotal)})
                        </button>
                      )}
                    </div>

                    <div className="space-y-2">
                      {formData.customServices.map((cs, idx) => (
                        <div
                          key={idx}
                          className="grid grid-cols-1 gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-2 lg:grid-cols-[1.4fr_1.3fr_0.9fr_0.9fr_auto] lg:items-end"
                        >
                          <div>
                            <label className="mb-1 block text-xs font-medium text-slate-600">
                              Service Name
                            </label>
                            <input
                              type="text"
                              value={cs.serviceName}
                              onChange={(e) =>
                                handleCustomServiceChange(
                                  idx,
                                  "serviceName",
                                  e.target.value,
                                )
                              }
                              placeholder="Service description"
                              className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
                              required
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-medium text-slate-600">
                              Description
                            </label>
                            <input
                              type="text"
                              value={cs.desc}
                              onChange={(e) =>
                                handleCustomServiceChange(
                                  idx,
                                  "desc",
                                  e.target.value,
                                )
                              }
                              placeholder="Optional notes"
                              className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-medium text-slate-600">
                              Rate / Amount (₹)
                            </label>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={cs.amount}
                              onChange={(e) =>
                                handleCustomServiceChange(
                                  idx,
                                  "amount",
                                  e.target.value,
                                )
                              }
                              className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
                              required
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-medium text-slate-600">
                              Service Date
                            </label>
                            <input
                              type="date"
                              value={cs.serviceDate}
                              onChange={(e) =>
                                handleCustomServiceChange(
                                  idx,
                                  "serviceDate",
                                  e.target.value,
                                )
                              }
                              className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveCustomService(idx)}
                            className="inline-flex h-9 items-center justify-center rounded-lg border border-red-200 px-3 text-xs font-semibold text-red-600 hover:bg-red-50 cursor-pointer"
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {formData.linkedServices.length === 0 &&
                  formData.customServices.length === 0 && (
                    <p className="text-xs text-slate-500">
                      No service line items attached. You can still generate with the entered subtotal or add a custom line item above.
                    </p>
                  )}
              </div>
            )}

            {/* Billing, Work Order & Tax Metadata */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
              {formData.invoiceType === "GST" && (
                <div>
                  <label className="block mb-1 text-xs font-medium text-slate-700">
                    Customer GST Number
                  </label>
                  <input
                    type="text"
                    name="gstNumber"
                    value={formData.gstNumber}
                    onChange={handleChange}
                    className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
                  />
                </div>
              )}
              <div>
                <label className="block mb-1 text-xs font-medium text-slate-700">
                  Billing Period
                </label>
                <input
                  type="text"
                  name="billingPeriod"
                  value={formData.billingPeriod}
                  onChange={handleChange}
                  placeholder="e.g. 01/12/2026 to 31/12/2026"
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block mb-1 text-xs font-medium text-slate-700">
                  Contract Period
                </label>
                <input
                  type="text"
                  name="contractPeriod"
                  value={formData.contractPeriod}
                  onChange={handleChange}
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block mb-1 text-xs font-medium text-slate-700">
                  Work Order Number
                </label>
                <input
                  type="text"
                  name="workOrderNumber"
                  value={formData.workOrderNumber}
                  onChange={handleChange}
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block mb-1 text-xs font-medium text-slate-700">
                  Work Order Date
                </label>
                <input
                  type="date"
                  name="workOrderDate"
                  value={formData.workOrderDate}
                  onChange={handleChange}
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
              {formData.invoiceType === "GST" && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block mb-1 text-xs font-medium text-slate-700">
                      HSN Code
                    </label>
                    <input
                      type="text"
                      name="hsnCode"
                      value={formData.hsnCode}
                      onChange={handleChange}
                      className="h-10 w-full rounded-lg border border-slate-300 px-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 text-xs font-medium text-slate-700">
                      SAC Code
                    </label>
                    <input
                      type="text"
                      name="sacCode"
                      value={formData.sacCode}
                      onChange={handleChange}
                      className="h-10 w-full rounded-lg border border-slate-300 px-2.5 text-sm"
                    />
                  </div>
                </div>
              )}
              <div>
                <label className="block mb-1 text-xs font-medium text-slate-700">
                  Premises Treated
                </label>
                <input
                  type="text"
                  name="premisesTreated"
                  value={formData.premisesTreated}
                  onChange={handleChange}
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block mb-1 text-xs font-medium text-slate-700">
                  Treatment Type
                </label>
                <input
                  type="text"
                  name="treatmentType"
                  value={formData.treatmentType}
                  onChange={handleChange}
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block mb-1 text-xs font-medium text-slate-700">
                Particulars
              </label>
              <textarea
                rows={2}
                name="particulars"
                value={formData.particulars}
                onChange={handleChange}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block mb-1 text-xs font-medium text-slate-700">
                  Amount In Words
                </label>
                <input
                  type="text"
                  name="amountInWords"
                  value={formData.amountInWords}
                  onChange={handleChange}
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block mb-1 text-xs font-medium text-slate-700">
                  Notes
                </label>
                <input
                  type="text"
                  name="notes"
                  value={formData.notes}
                  onChange={handleChange}
                  placeholder="Invoice notes or terms"
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
            </div>

            {submitError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                {submitError}
              </div>
            )}
          </div>

          {/* Fixed Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4 shrink-0">
            <p className="text-xs text-slate-500">
              A new unique invoice number will be assigned automatically on generation.
            </p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting || isLoadingSource || isSourceCancelled}
                className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSubmitting
                  ? "Generating..."
                  : isLoadingSource
                    ? "Loading..."
                    : "Generate Invoice"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

export default GenerateNextInvoiceModal;
