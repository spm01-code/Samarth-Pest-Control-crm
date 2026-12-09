import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useDispatch, useSelector } from "react-redux";
import { updateInvoice } from "../slices/invoiceSlice";
import { toast } from "../utils/toast";
import { getErrorMessage } from "../utils/errorHandler";
import { formatDateForInput } from "../utils/dateUtils";
import { useScrollLock } from "../hooks/useScrollLock";

const roundCurrency = (val) =>
  Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;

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
    if (hundred && rest) return `${ones[hundred]} Hundred ${convertBelowHundred(rest)}`;
    if (hundred) return `${ones[hundred]} Hundred`;
    return convertBelowHundred(rest);
  };
  const rupees = Math.round(Number(amount || 0));
  if (rupees === 0) return "Zero";
  const crore = Math.floor(rupees / 10000000);
  const lakh = Math.floor((rupees % 10000000) / 100000);
  const thousand = Math.floor((rupees % 100000) / 1000);
  const rest = rupees % 1000;
  let words = "";
  if (crore) words += `${convertBelowThousand(crore)} Crore `;
  if (lakh) words += `${convertBelowThousand(lakh)} Lakh `;
  if (thousand) words += `${convertBelowThousand(thousand)} Thousand `;
  if (rest) words += convertBelowThousand(rest);
  return words.trim();
};

const resolveStoredRate = (invoice, pctField, amtField) => {
  const pct = Number(invoice?.tax?.[pctField] || 0);
  if (pct > 0) return pct;
  const amt = Number(invoice?.tax?.[amtField] || 0);
  const sub = Number(invoice?.subtotal || 0);
  if (amt > 0 && sub > 0) {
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
  amountPaid,
}) => {
  const rawSub = subtotal === "" || subtotal === null || subtotal === undefined ? NaN : Number(subtotal);
  const isValidSubtotal = Number.isFinite(rawSub) && rawSub >= 0;
  const safeSubtotal = isValidSubtotal ? roundCurrency(rawSub) : 0;

  const isGst = invoiceType === "GST";
  const isInter = isGst && taxMode === "INTER_STATE";

  const cgstRate = isGst && !isInter ? Math.max(0, Number(cgstPercentage || 0)) : 0;
  const sgstRate = isGst && !isInter ? Math.max(0, Number(sgstPercentage || 0)) : 0;
  const igstRate = isGst && isInter ? Math.max(0, Number(igstPercentage || 0)) : 0;

  const cgstAmount = roundCurrency((safeSubtotal * cgstRate) / 100);
  const sgstAmount = roundCurrency((safeSubtotal * sgstRate) / 100);
  const igstAmount = roundCurrency((safeSubtotal * igstRate) / 100);
  const totalTax = roundCurrency(cgstAmount + sgstAmount + igstAmount);
  const totalAmount = roundCurrency(safeSubtotal + totalTax);

  const rawPaid = amountPaid === "" || amountPaid === null || amountPaid === undefined ? 0 : Number(amountPaid);
  const isValidPaid = Number.isFinite(rawPaid) && rawPaid >= 0;
  const safePaid = isValidPaid ? roundCurrency(rawPaid) : 0;
  const balanceAmount = roundCurrency(totalAmount - safePaid);

  return {
    isValidSubtotal,
    safeSubtotal,
    cgstAmount,
    sgstAmount,
    igstAmount,
    totalTax,
    totalAmount,
    isValidPaid,
    safePaid,
    balanceAmount,
  };
};

const getInitialFormData = (invoice) => {
  const cgstPercentage = resolveStoredRate(invoice, "cgstPercentage", "cgstAmount");
  const sgstPercentage = resolveStoredRate(invoice, "sgstPercentage", "sgstAmount");
  const igstPercentage = resolveStoredRate(invoice, "igstPercentage", "igstAmount");
  const hasIgst = igstPercentage > 0 || Number(invoice?.tax?.igstAmount || 0) > 0;
  const initialSubtotal =
    invoice?.subtotal !== undefined && invoice?.subtotal !== null
      ? invoice.subtotal
      : invoice?.totalAmount ?? 0;

  return {
    invoiceNumber: invoice?.invoiceNumber || "",
    invoiceType: invoice?.invoiceType || "GST",
    taxMode: hasIgst ? "INTER_STATE" : "INTRA_STATE",
    subtotal: initialSubtotal,
    dueDate: formatDateForInput(invoice?.dueDate),
    workOrderNumber: invoice?.workOrderNumber || "",
    workOrderDate: formatDateForInput(invoice?.workOrderDate),
    gstNumber: invoice?.gstNumber || "",
    particulars: invoice?.particulars || "",
    billingPeriod: invoice?.billingPeriod || "",
    contractPeriod: invoice?.contractPeriod || "",
    premisesTreated: invoice?.premisesTreated || "",
    treatmentType: invoice?.treatmentType || "",
    hsnCode: invoice?.hsnCode || "",
    sacCode: invoice?.sacCode || "",
    cgstPercentage,
    sgstPercentage,
    igstPercentage,
    amountInWords: invoice?.amountInWords || "",
    paymentStatus: invoice?.paymentStatus || "Pending",
    paymentMethod: invoice?.paymentMethod || "",
    amountPaid: invoice?.amountPaid ?? 0,
    paymentDate: formatDateForInput(invoice?.paymentDate),
    transactionReference:
      invoice?.transactionReference || "",
    notes: invoice?.notes || "",
    pdfFileName: invoice?.pdfFileName || "",
    pdfPath: invoice?.pdfPath || "",
    status: invoice?.status || "Generated",
    revisionReason: "",
  };
};

function EditInvoiceModal({
  isOpen,
  onClose,
  invoice,
  onUpdated,
}) {
  useScrollLock(isOpen);
  const dispatch = useDispatch();
  const { invoices } = useSelector((state) => state.invoice);

  const [formData, setFormData] = useState(
    getInitialFormData(invoice)
  );
  const [isAmountInWordsManual, setIsAmountInWordsManual] = useState(() => {
    const existingWords = String(invoice?.amountInWords || "").trim().toLowerCase();
    if (!existingWords) return false;
    const autoWords = `Rupees ${numberToWords(invoice?.totalAmount ?? 0)} Only`.toLowerCase();
    return existingWords !== autoWords;
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");

  const recordedHistorySum = useMemo(
    () =>
      roundCurrency(
        (invoice?.paymentHistory || []).reduce(
          (sum, entry) => sum + Number(entry?.receivedAmount || 0),
          0,
        ),
      ),
    [invoice],
  );

  const summary = useMemo(() => computeTotals(formData), [formData]);

  const applyDerivedUpdates = (nextData, forceAutoWords = false) => {
    const nextSummary = computeTotals(nextData);
    const updated = { ...nextData };

    if (!isAmountInWordsManual || forceAutoWords) {
      updated.amountInWords = `Rupees ${numberToWords(nextSummary.totalAmount)} Only`;
    }

    if (
      updated.paymentStatus !== "Cancelled" &&
      updated.paymentStatus !== "Overdue"
    ) {
      if (
        nextSummary.balanceAmount <= 0 &&
        nextSummary.totalAmount > 0 &&
        nextSummary.safePaid >= nextSummary.totalAmount
      ) {
        updated.paymentStatus = "Paid";
      } else if (nextSummary.safePaid > 0) {
        updated.paymentStatus = "Partially Paid";
      } else {
        updated.paymentStatus = "Pending";
      }
    }

    return updated;
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setSubmitError("");

    if (name === "amountInWords") {
      setIsAmountInWordsManual(value.trim() !== "");
      setFormData((prev) => ({ ...prev, amountInWords: value }));
      return;
    }

    const amountAffectingFields = new Set([
      "subtotal",
      "invoiceType",
      "cgstPercentage",
      "sgstPercentage",
      "igstPercentage",
      "amountPaid",
    ]);

    setFormData((prev) => {
      const next = { ...prev, [name]: value };
      if (amountAffectingFields.has(name)) {
        return applyDerivedUpdates(next);
      }
      return next;
    });
  };

  const handleTaxModeChange = (mode) => {
    setSubmitError("");
    if (mode === "INTER_STATE") {
      const combinedRate =
        Number(formData.cgstPercentage || 0) + Number(formData.sgstPercentage || 0);
      setFormData((prev) =>
        applyDerivedUpdates({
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
        applyDerivedUpdates({
          ...prev,
          taxMode: "INTRA_STATE",
          cgstPercentage: splitRate,
          sgstPercentage: splitRate,
          igstPercentage: 0,
        }),
      );
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;
    setSubmitError("");

    const trimmedInvoiceNumber = String(formData.invoiceNumber || "").trim();
    if (!trimmedInvoiceNumber) {
      const msg = "Invoice number is required.";
      setSubmitError(msg);
      toast.error(msg);
      return;
    }

    // Frontend duplicate check (excluding the current invoice being edited)
    const isDuplicate = Array.isArray(invoices) && invoices.some(
      (inv) =>
        inv._id !== invoice._id &&
        inv.invoiceNumber?.trim().toLowerCase() === trimmedInvoiceNumber.toLowerCase()
    );

    if (isDuplicate) {
      const msg = "This invoice number already exists. Please enter a different invoice number.";
      setSubmitError(msg);
      toast.error(msg);
      return;
    }

    if (
      formData.subtotal === "" ||
      formData.subtotal === null ||
      !summary.isValidSubtotal
    ) {
      const msg = "Please enter a valid non-negative invoice amount (subtotal).";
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
        const parsedRate = Number(r);
        if (r === "" || !Number.isFinite(parsedRate) || parsedRate < 0 || parsedRate > 100) {
          const msg = "Tax percentages must be valid numbers between 0 and 100.";
          setSubmitError(msg);
          toast.error(msg);
          return;
        }
      }
    }

    if (!summary.isValidPaid) {
      const msg = "Amount paid must be a valid non-negative number.";
      setSubmitError(msg);
      toast.error(msg);
      return;
    }

    if (recordedHistorySum > 0 && summary.safePaid + 0.001 < recordedHistorySum) {
      const msg = `Amount paid (₹${summary.safePaid.toLocaleString("en-IN")}) cannot be less than recorded payment history total (₹${recordedHistorySum.toLocaleString("en-IN")}).`;
      setSubmitError(msg);
      toast.error(msg);
      return;
    }

    if (summary.totalAmount + 0.001 < summary.safePaid) {
      const msg = `New invoice total (₹${summary.totalAmount.toLocaleString("en-IN")}) cannot be less than the amount already collected (₹${summary.safePaid.toLocaleString("en-IN")}). Please record a refund or credit adjustment before reducing the invoice amount.`;
      setSubmitError(msg);
      toast.error(msg);
      return;
    }

    const isNonGst = formData.invoiceType === "NON_GST";
    const invoiceData = {
      ...formData,
      invoiceNumber: trimmedInvoiceNumber,
      subtotal: summary.safeSubtotal,
      amountPaid: summary.safePaid,
      ...(isNonGst
        ? { cgstPercentage: 0, sgstPercentage: 0, igstPercentage: 0 }
        : formData.taxMode === "INTER_STATE"
        ? { cgstPercentage: 0, sgstPercentage: 0, igstPercentage: Number(formData.igstPercentage || 0) }
        : { cgstPercentage: Number(formData.cgstPercentage || 0), sgstPercentage: Number(formData.sgstPercentage || 0), igstPercentage: 0 }),
    };
    delete invoiceData.taxMode;

    if (!invoiceData.paymentMethod) {
      delete invoiceData.paymentMethod;
    }
    if (!invoiceData.revisionReason?.trim()) {
      delete invoiceData.revisionReason;
    }

    try {
      setIsSubmitting(true);
      const result = await dispatch(
        updateInvoice({
          id: invoice._id,
          invoiceData,
        })
      );

      if (updateInvoice.fulfilled.match(result)) {
        onUpdated?.(result.payload?.invoice);
        onClose();
        toast.success("Invoice updated successfully.");
      } else {
        const msg = getErrorMessage(
          result.payload || result.error,
          "Failed to update invoice. Please try again."
        );
        setSubmitError(msg);
        toast.error(msg);
      }
    } catch (error) {
      const msg = getErrorMessage(
        error,
        "Failed to update invoice. Please try again."
      );
      setSubmitError(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex justify-center items-start sm:items-center overflow-y-auto z-50 p-4 sm:p-6 md:p-10">
      <div className="bg-white rounded-xl shadow-lg w-full max-w-5xl p-6 max-h-[90vh] overflow-y-auto my-auto">
        <div className="flex justify-between items-center mb-6">
          <h2 className="text-xl font-bold">
            Edit Invoice
          </h2>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit invoice dialog"
            className="text-xl leading-none text-slate-500 hover:text-slate-800"
          >
            &times;
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="space-y-6"
        >
          {invoice?.isPackageInvoice && (
            <div className="bg-indigo-50 border border-indigo-200 rounded-xl px-4 py-3 text-xs text-indigo-800">
              <strong>Package Invoice ({invoice.packageSnapshot?.packageReference || "Consolidated"}):</strong>{" "}
              Modifying the invoice amount updates this invoice&apos;s subtotal, taxes, and balance while keeping the linked package and customer records unchanged.
            </div>
          )}

          <div className="grid md:grid-cols-3 gap-4">
            <div>
              <label className="block mb-1 font-medium">Invoice Number</label>
              <input
                type="text"
                name="invoiceNumber"
                value={formData.invoiceNumber}
                onChange={handleChange}
                required
                className="w-full border rounded-lg p-2 font-mono font-bold text-slate-800"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Invoice Type</label>
              <select name="invoiceType" value={formData.invoiceType} onChange={handleChange} className="w-full border rounded-lg p-2">
                <option value="GST">GST Invoice</option>
                <option value="NON_GST">Without GST</option>
              </select>
            </div>
            <div>
              <label className="block mb-1 font-medium">
                {formData.invoiceType === "GST"
                  ? "Taxable Amount / Subtotal (₹)"
                  : "Invoice Amount (₹)"}
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                name="subtotal"
                value={formData.subtotal}
                onChange={handleChange}
                required
                className="w-full border rounded-lg p-2 font-semibold text-slate-900"
              />
            </div>
          </div>
          <div className="grid md:grid-cols-3 gap-4">
            <div>
              <label className="block mb-1 font-medium">
                Due Date
              </label>

              <input
                type="date"
                name="dueDate"
                value={formData.dueDate}
                onChange={handleChange}
                className="w-full border rounded-lg p-2"
              />
            </div>

            <div>
              <label className="block mb-1 font-medium">
                Work Order Number
              </label>

              <input
                type="text"
                name="workOrderNumber"
                value={formData.workOrderNumber}
                onChange={handleChange}
                className="w-full border rounded-lg p-2"
              />
            </div>

            <div>
              <label className="block mb-1 font-medium">
                Work Order Date
              </label>

              <input
                type="date"
                name="workOrderDate"
                value={formData.workOrderDate}
                onChange={handleChange}
                className="w-full border rounded-lg p-2"
              />
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            {formData.invoiceType === "GST" && <div>
              <label className="block mb-1 font-medium">
                Customer GST Number
              </label>

              <input
                type="text"
                name="gstNumber"
                value={formData.gstNumber}
                onChange={handleChange}
                className="w-full border rounded-lg p-2"
              />
            </div>}

            <div>
              <label className="block mb-1 font-medium">
                Premises Treated
              </label>

              <input
                type="text"
                name="premisesTreated"
                value={formData.premisesTreated}
                onChange={handleChange}
                className="w-full border rounded-lg p-2"
              />
            </div>

            <div>
              <label className="block mb-1 font-medium">
                Treatment Type
              </label>

              <input
                type="text"
                name="treatmentType"
                value={formData.treatmentType}
                onChange={handleChange}
                className="w-full border rounded-lg p-2"
              />
            </div>

            <div>
              <label className="block mb-1 font-medium">
                Billing Period
              </label>

              <input
                type="text"
                name="billingPeriod"
                value={formData.billingPeriod}
                onChange={handleChange}
                placeholder="e.g. 01/09/2026 to 30/09/2026"
                className="w-full border rounded-lg p-2"
              />
            </div>

            <div>
              <label className="block mb-1 font-medium">
                Contract Period
              </label>

              <input
                type="text"
                name="contractPeriod"
                value={formData.contractPeriod}
                onChange={handleChange}
                placeholder="e.g. 01/09/2026 to 31/08/2027"
                className="w-full border rounded-lg p-2"
              />
            </div>

            {formData.invoiceType === "GST" && <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block mb-1 font-medium">
                  HSN Code
                </label>

                <input
                  type="text"
                  name="hsnCode"
                  value={formData.hsnCode}
                  onChange={handleChange}
                  className="w-full border rounded-lg p-2"
                />
              </div>

              <div>
                <label className="block mb-1 font-medium">
                  SAC Code
                </label>

                <input
                  type="text"
                  name="sacCode"
                  value={formData.sacCode}
                  onChange={handleChange}
                  className="w-full border rounded-lg p-2"
                />
              </div>
            </div>}
          </div>

          <div>
            <label className="block mb-1 font-medium">
              Particulars
            </label>

            <textarea
              rows="3"
              name="particulars"
              value={formData.particulars}
              onChange={handleChange}
              className="w-full border rounded-lg p-2"
            />
          </div>

          <div>
            <label className="block mb-1 font-medium">
              Amount In Words
            </label>

            <input
              type="text"
              name="amountInWords"
              value={formData.amountInWords}
              onChange={handleChange}
              className="w-full border rounded-lg p-2"
            />
          </div>

          {formData.invoiceType === "GST" && (
            <div className="space-y-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <label className="font-semibold text-slate-800 text-sm">Tax Mode</label>
                <div className="inline-flex rounded-lg border bg-white p-1" role="group" aria-label="Tax mode">
                  <button
                    type="button"
                    onClick={() => handleTaxModeChange("INTRA_STATE")}
                    className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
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
                    className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
                      formData.taxMode === "INTER_STATE"
                        ? "bg-blue-600 text-white"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Inter-State (IGST)
                  </button>
                </div>
              </div>

              {formData.taxMode === "INTER_STATE" ? (
                <div>
                  <label className="block mb-1 text-xs font-medium text-slate-700">IGST %</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    name="igstPercentage"
                    value={formData.igstPercentage}
                    onChange={handleChange}
                    className="w-full max-w-xs border rounded-lg p-2 bg-white"
                  />
                </div>
              ) : (
                <div className="grid md:grid-cols-2 gap-4">
                  <div>
                    <label className="block mb-1 text-xs font-medium text-slate-700">CGST %</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      name="cgstPercentage"
                      value={formData.cgstPercentage}
                      onChange={handleChange}
                      className="w-full border rounded-lg p-2 bg-white"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 text-xs font-medium text-slate-700">SGST %</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      name="sgstPercentage"
                      value={formData.sgstPercentage}
                      onChange={handleChange}
                      className="w-full border rounded-lg p-2 bg-white"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="grid md:grid-cols-3 gap-4">
            <div>
              <label className="block mb-1 font-medium">
                Payment Status
              </label>

              <select
                name="paymentStatus"
                value={formData.paymentStatus}
                onChange={handleChange}
                className="w-full border rounded-lg p-2"
              >
                <option value="Pending">Pending</option>
                <option value="Partially Paid">
                  Partially Paid
                </option>
                <option value="Paid">Paid</option>
                <option value="Overdue">Overdue</option>
                <option value="Cancelled">
                  Cancelled
                </option>
              </select>
            </div>

            <div>
              <label className="block mb-1 font-medium">
                Payment Method
              </label>

              <select
                name="paymentMethod"
                value={formData.paymentMethod}
                onChange={handleChange}
                className="w-full border rounded-lg p-2"
              >
                <option value="">Select Method</option>
                <option value="Cash">Cash</option>
                <option value="UPI">UPI</option>
                <option value="Bank Transfer">
                  Bank Transfer
                </option>
                <option value="Cheque">Cheque</option>
                <option value="Card">Card</option>
              </select>
            </div>

            <div>
              <label className="block mb-1 font-medium">
                Amount Paid
              </label>

              <input
                type="number"
                min="0"
                step="0.01"
                name="amountPaid"
                value={formData.amountPaid}
                onChange={handleChange}
                className="w-full border rounded-lg p-2"
              />
              {recordedHistorySum > 0 && (
                <p className="text-[11px] text-slate-500 mt-1">
                  Recorded payment history: ₹{recordedHistorySum.toLocaleString("en-IN")}
                </p>
              )}
            </div>

            <div>
              <label className="block mb-1 font-medium">
                Payment Date
              </label>

              <input
                type="date"
                name="paymentDate"
                value={formData.paymentDate}
                onChange={handleChange}
                className="w-full border rounded-lg p-2"
              />
            </div>

            <div>
              <label className="block mb-1 font-medium">
                Transaction Reference
              </label>

              <input
                type="text"
                name="transactionReference"
                value={formData.transactionReference}
                onChange={handleChange}
                className="w-full border rounded-lg p-2"
              />
            </div>

            <div>
              <label className="block mb-1 font-medium">
                Invoice Status
              </label>

              <select
                name="status"
                value={formData.status}
                onChange={handleChange}
                className="w-full border rounded-lg p-2"
              >
                <option value="Draft">Draft</option>
                <option value="Generated">
                  Generated
                </option>
                <option value="Sent">Sent</option>
                <option value="Cancelled">
                  Cancelled
                </option>
              </select>
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            <div>
              <label className="block mb-1 font-medium">
                PDF File Name
              </label>

              <input
                type="text"
                name="pdfFileName"
                value={formData.pdfFileName}
                onChange={handleChange}
                className="w-full border rounded-lg p-2"
              />
            </div>

            <div>
              <label className="block mb-1 font-medium">
                PDF Path
              </label>

              <input
                type="text"
                name="pdfPath"
                value={formData.pdfPath}
                onChange={handleChange}
                className="w-full border rounded-lg p-2"
              />
            </div>
          </div>

          <div>
            <label className="block mb-1 font-medium">
              Notes
            </label>

            <textarea
              rows="4"
              name="notes"
              value={formData.notes}
              onChange={handleChange}
              className="w-full border rounded-lg p-2"
            />
          </div>

          {/* Live Calculated Totals Summary */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2 text-sm">
            <div className="flex justify-between text-slate-600">
              <span>{formData.invoiceType === "GST" ? "Taxable Subtotal" : "Invoice Amount"}</span>
              <span className="font-semibold text-slate-900">
                ₹{summary.safeSubtotal.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>
            {formData.invoiceType === "GST" && (
              <>
                {formData.taxMode === "INTER_STATE" ? (
                  <div className="flex justify-between text-slate-600">
                    <span>IGST ({Number(formData.igstPercentage || 0)}%)</span>
                    <span>₹{summary.igstAmount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                  </div>
                ) : (
                  <>
                    <div className="flex justify-between text-slate-600">
                      <span>CGST ({Number(formData.cgstPercentage || 0)}%)</span>
                      <span>₹{summary.cgstAmount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>SGST ({Number(formData.sgstPercentage || 0)}%)</span>
                      <span>₹{summary.sgstAmount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                  </>
                )}
                <div className="flex justify-between text-slate-700 font-medium">
                  <span>Total Tax</span>
                  <span>₹{summary.totalTax.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
              </>
            )}
            <hr className="border-slate-200" />
            <div className="flex justify-between font-bold text-base text-slate-900">
              <span>Grand Total</span>
              <span>₹{summary.totalAmount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Amount Paid</span>
              <span className="text-emerald-700 font-medium">
                ₹{summary.safePaid.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>
            <div className="flex justify-between font-semibold">
              <span className="text-slate-700">Outstanding Balance</span>
              <span className={summary.balanceAmount < 0 ? "text-red-600" : "text-slate-900"}>
                ₹{summary.balanceAmount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>

            {summary.isValidSubtotal && summary.totalAmount + 0.001 < summary.safePaid && (
              <div className="mt-2 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
                New invoice total cannot be lower than the amount already collected (₹{summary.safePaid.toLocaleString("en-IN")}). Please record a refund or credit adjustment first.
              </div>
            )}
          </div>

          {submitError && (
            <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
              {submitError}
            </div>
          )}

          <div className="flex justify-end gap-3 pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 border rounded-lg disabled:opacity-50 cursor-pointer"
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={isSubmitting}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60 cursor-pointer"
            >
              {isSubmitting ? "Saving..." : "Save Changes"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}

export default EditInvoiceModal;
