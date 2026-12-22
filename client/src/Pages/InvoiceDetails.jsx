import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { useDispatch, useSelector } from "react-redux";
import { BASE_URL } from "../API/apiConfig";
import { fetchInvoiceById } from "../slices/invoiceSlice";
import { deleteInvoice } from "../slices/invoiceSlice";
import { useNavigate } from "react-router-dom";
import EditInvoiceModal from "../Components/EditInvoiceModel";
import GenerateNextInvoiceModal from "../Components/GenerateNextInvoiceModal";
import DocumentPreviewModal from "../Components/DocumentPreviewModal";
import { FaArrowLeft } from "react-icons/fa";
import { HiOutlineDocumentDuplicate } from "react-icons/hi2";
import { toast } from "../utils/toast";
import { getErrorMessage } from "../utils/errorHandler";
import { formatDateOnly as formatDate, formatTimestamp } from "../utils/dateUtils";
import usePermission from "../hooks/usePermission";

function InvoiceDetails() {
  const { id } = useParams();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { isAdmin, canCreate } = usePermission();
  const [showEditModal, setShowEditModal] = useState(false);
  const [showGenerateNextModal, setShowGenerateNextModal] = useState(false);
  const [showPreview, setShowPreview] = useState(false);

  const {
    invoice,
    generatedFrom,
    generatedInvoices = [],
    loading,
    error,
  } = useSelector((state) => state.invoice);
  const token = useSelector((state) => state.auth.token);

  useEffect(() => {
    dispatch(fetchInvoiceById(id));
  }, [dispatch, id]);

  const getPaymentStatusColor = (status) => {
    switch (status) {
      case "Paid":
        return "bg-green-100 text-green-700";

      case "Partially Paid":
        return "bg-yellow-100 text-yellow-700";

      case "Overdue":
        return "bg-red-100 text-red-700";

      case "Cancelled":
        return "bg-gray-100 text-gray-700";

      default:
        return "bg-blue-100 text-blue-700";
    }
  };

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

    const convertBelowHundred = (number) => {
      if (number < 20) return ones[number];

      const ten = Math.floor(number / 10);
      const one = number % 10;

      return `${tens[ten]} ${ones[one]}`.trim();
    };

    const convertBelowThousand = (number) => {
      const hundred = Math.floor(number / 100);
      const rest = number % 100;

      if (hundred && rest) {
        return `${ones[hundred]} Hundred ${convertBelowHundred(rest)}`;
      }

      if (hundred) {
        return `${ones[hundred]} Hundred`;
      }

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

  if (loading) {
    return (
      <div className="p-6">
        <div className="bg-white rounded-xl shadow p-6">Loading invoice...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6">
        <div className="bg-red-100 text-red-600 p-4 rounded-xl">{error}</div>
      </div>
    );
  }

  if (!invoice) {
    return (
      <div className="p-6">
        <div className="bg-white rounded-xl shadow p-6">Invoice not found</div>
      </div>
    );
  }

  const handleDelete = async () => {
    const confirmed = window.confirm(
      "Are you sure you want to delete this invoice?",
    );

    if (!confirmed) return;

    try {
      await dispatch(deleteInvoice(invoice._id)).unwrap();
      navigate("/invoices");
      toast.success("Invoice deleted successfully.");
    } catch (error) {
      toast.error(
        getErrorMessage(
          error,
          "Failed to delete invoice. Please try again."
        )
      );
    }
  };

  return (
    <div className="min-h-screen bg-[#f5f7fb] p-4 sm:p-6 lg:p-8">
      {/* Header */}
      <button
        onClick={() => navigate(-1)}
        className="mb-4 bg-white px-4 py-2 rounded-lg shadow cursor-pointer hover:bg-slate-200 flex items-center gap-2"
      >
        <FaArrowLeft /> Back
      </button>

      <div className="bg-white rounded-xl shadow-sm p-6 mb-6">
        <div className="flex flex-col md:flex-row justify-between gap-4">
          <div>
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-3xl font-bold">{invoice.invoiceNumber}</h1>
              {invoice.isPackageInvoice && invoice.packageId && (
                <button
                  type="button"
                  onClick={() =>
                    navigate(
                      `/packages/${
                        typeof invoice.packageId === "object"
                          ? invoice.packageId._id
                          : invoice.packageId
                      }`,
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 cursor-pointer"
                >
                  Package Invoice:{" "}
                  {invoice.packageSnapshot?.packageName ||
                    invoice.packageSnapshot?.packageReference ||
                    "View Package"}
                </button>
              )}
            </div>

            <p className="text-gray-500 mt-1">Invoice Details</p>
          </div>

          <div className="flex flex-wrap gap-2">
            {canCreate && (
              <button
                type="button"
                onClick={() => {
                  if (
                    invoice.status === "Cancelled" ||
                    invoice.paymentStatus === "Cancelled"
                  ) {
                    toast.error(
                      "Cannot generate a new invoice from a cancelled invoice.",
                    );
                    return;
                  }
                  setShowGenerateNextModal(true);
                }}
                title={
                  invoice.status === "Cancelled" ||
                  invoice.paymentStatus === "Cancelled"
                    ? "Cannot generate a new invoice from a cancelled invoice"
                    : "Generate Next Invoice"
                }
                className={`inline-flex items-center gap-1.5 text-white px-4 py-2.5 rounded-lg font-semibold transition ${
                  invoice.status === "Cancelled" ||
                  invoice.paymentStatus === "Cancelled"
                    ? "bg-emerald-600/50 cursor-not-allowed"
                    : "bg-emerald-600 cursor-pointer hover:bg-emerald-700"
                }`}
              >
                <HiOutlineDocumentDuplicate className="size-4 shrink-0" />
                Generate Next Invoice
              </button>
            )}

            <button
              onClick={() => setShowPreview(true)}
              className="bg-slate-900 cursor-pointer text-white px-5 py-2.5 rounded-lg font-semibold hover:bg-black transition"
            >
              Preview PDF
            </button>

            {isAdmin && (
              <>
                <button
                  onClick={() => setShowEditModal(true)}
                  className="bg-blue-800 cursor-pointer text-white px-5 py-1 rounded-lg hover:bg-blue-900 transition"
                >
                  Edit
                </button>
                <button
                  onClick={handleDelete}
                  className="bg-red-700 cursor-pointer text-white px-5 py-1 rounded-lg hover:bg-red-800 transition"
                >
                  Delete
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Summary Cards */}

      <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-6">
        <div className="bg-white rounded-xl shadow-sm p-5">
          <p className="text-gray-500 text-sm">Total Amount</p>

          <h2 className="text-3xl font-bold mt-2">
            ₹{invoice.totalAmount?.toLocaleString()}
          </h2>
        </div>

        <div className="bg-white rounded-xl shadow-sm p-5">
          <p className="text-gray-500 text-sm">Amount Paid</p>

          <h2 className="text-3xl font-bold text-green-600 mt-2">
            ₹{invoice.amountPaid?.toLocaleString()}
          </h2>
        </div>

        <div className="bg-white rounded-xl shadow-sm p-5">
          <p className="text-gray-500 text-sm">Balance</p>

          <h2 className="text-3xl font-bold text-red-600 mt-2">
            ₹{invoice.balanceAmount?.toLocaleString()}
          </h2>
        </div>

        <div className="bg-white rounded-xl shadow-sm p-5">
          <p className="text-gray-500 text-sm">Payment Status</p>

          <div className="mt-3">
            <span
              className={`px-3 py-1 rounded-full text-sm font-medium ${getPaymentStatusColor(
                invoice.paymentStatus,
              )}`}
            >
              {invoice.paymentStatus}
            </span>
          </div>
        </div>
      </div>

      {/* Customer + Invoice Info */}

      <div className="grid md:grid-cols-2 gap-6 mb-6">
        <div className="bg-white rounded-xl shadow-sm p-6">
          <h2 className="text-xl font-semibold mb-5">Customer Information</h2>

          <div className="space-y-3">
            <p>
              <strong>Name:</strong> {invoice.customer?.fullName}
            </p>

            <p>
              <strong>Phone:</strong> {invoice.customer?.phone}
            </p>

            <p>
              <strong>Alternate Phone:</strong>{" "}
              {invoice.customer?.alternatePhone || "-"}
            </p>

            <p>
              <strong>Company:</strong> {invoice.customer?.companyName || "-"}
            </p>

            <p>
              <strong>Customer Type:</strong> {invoice.customer?.customerType}
            </p>
          </div>
        </div>

        <div className="bg-white rounded-xl shadow-sm p-6">
          <h2 className="text-xl font-semibold mb-5">Invoice Information</h2>

          <div className="space-y-3">
            <p>
              <strong>Invoice Number:</strong> {invoice.invoiceNumber}
            </p>

            <p>
              <strong>Invoice Date:</strong> {formatDate(invoice.invoiceDate)}
            </p>

            <p>
              <strong>Due Date:</strong> {formatDate(invoice.dueDate)}
            </p>

            <p>
              <strong>Work Order Number:</strong>{" "}
              {invoice.workOrderNumber || "-"}
            </p>

            <p>
              <strong>Work Order Date:</strong>{" "}
              {formatDate(invoice.workOrderDate)}
            </p>

            <p>
              <strong>Status:</strong> {invoice.status}
            </p>

            <p>
              <strong>Generated By:</strong>{" "}
              {invoice.generatedBy?.fullName || "-"}
            </p>

            <p>
              <strong>Created:</strong>{" "}
              {formatTimestamp(invoice.createdAt, "-", true)}
            </p>
          </div>
        </div>
      </div>

      {/* Invoice Content */}

      <div className="bg-white rounded-xl shadow-sm p-6 mb-6">
        <h2 className="text-xl font-semibold mb-5">Invoice Content</h2>

        <p className="mb-4"><strong>Invoice Type:</strong> {invoice.invoiceType === "NON_GST" ? "Without GST" : "GST Invoice"}</p>

        <div className="grid md:grid-cols-2 gap-4">
          {invoice.invoiceType !== "NON_GST" && <p>
            <strong>Customer GST Number:</strong>{" "}
            {invoice.gstNumber || "-"}
          </p>}

          <p>
            <strong>Premises Treated:</strong>{" "}
            {invoice.premisesTreated || "-"}
          </p>

          <p>
            <strong>Treatment Type:</strong>{" "}
            {invoice.treatmentType || "-"}
          </p>

          <p>
            <strong>Billing Period:</strong>{" "}
            {invoice.billingPeriod || "-"}
          </p>

          <p>
            <strong>Contract Period:</strong>{" "}
            {invoice.contractPeriod || "-"}
          </p>

          {invoice.invoiceType !== "NON_GST" && <p>
            <strong>HSN Code:</strong>{" "}
            {invoice.hsnCode || "-"}
          </p>}

          {invoice.invoiceType !== "NON_GST" && <p>
            <strong>SAC Code:</strong>{" "}
            {invoice.sacCode || "-"}
          </p>}
        </div>

        <div className="mt-5">
          <p className="font-semibold mb-2">Particulars</p>

          <p className="text-gray-700">
            {invoice.particulars || "-"}
          </p>
        </div>
      </div>

      {/* Services */}

      <div className="bg-white rounded-xl shadow-sm p-6 mb-6">
        <h2 className="text-xl font-semibold mb-5">Services</h2>

        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b">
                <th className="text-left py-3">Service</th>

                <th className="text-left py-3">Description</th>

                <th className="text-right py-3">Amount</th>
              </tr>
            </thead>

            <tbody>
              {invoice.isPackageInvoice &&
              Array.isArray(invoice.packageSnapshot?.services) &&
              invoice.packageSnapshot.services.length > 0 ? (
                invoice.packageSnapshot.services.map((service, idx) => (
                  <tr key={service.serviceId || idx} className="border-b">
                    <td className="py-4">
                      <span className="font-medium text-slate-900">
                        {service.serviceName}
                      </span>
                      {service.frequency && (
                        <span className="ml-2 text-xs capitalize px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-medium">
                          {service.frequency}
                        </span>
                      )}
                    </td>

                    <td className="py-4">{service.desc || "-"}</td>

                    <td className="py-4 text-right text-slate-500 text-sm italic">
                      Included in Package (₹{Number(invoice.subtotal || 0).toLocaleString()} total)
                    </td>
                  </tr>
                ))
              ) : (
                <>
                  {invoice.services?.map((service) => (
                    <tr key={service._id} className="border-b">
                      <td className="py-4">{service.serviceName}</td>

                      <td className="py-4">{service.desc || "-"}</td>

                      <td className="py-4 text-right font-semibold">
                        {service.amount !== null && service.amount !== undefined
                          ? `₹${service.amount?.toLocaleString()}`
                          : "-"}
                      </td>
                    </tr>
                  ))}
                  {invoice.customServices?.map((cs, idx) => (
                    <tr key={cs._id || `custom-${idx}`} className="border-b">
                      <td className="py-4">
                        <span className="font-medium text-slate-900">
                          {cs.serviceName}
                        </span>
                        <span className="ml-2 text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
                          Custom
                        </span>
                      </td>

                      <td className="py-4">{cs.desc || "-"}</td>

                      <td className="py-4 text-right font-semibold">
                        ₹{Number(cs.amount || 0).toLocaleString("en-IN")}
                      </td>
                    </tr>
                  ))}
                </>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Tax & Amount */}

      <div className="grid md:grid-cols-2 gap-6 mb-6">
        {invoice.invoiceType !== "NON_GST" && <div className="bg-white rounded-xl shadow-sm p-6">
          <h2 className="text-xl font-semibold mb-5">Tax Breakdown</h2>

          <div className="space-y-4">
            <div>
              CGST ({invoice.tax?.cgstPercentage}
              %)
              <span className="float-right">₹{invoice.tax?.cgstAmount}</span>
            </div>

            <div>
              SGST ({invoice.tax?.sgstPercentage}
              %)
              <span className="float-right">₹{invoice.tax?.sgstAmount}</span>
            </div>

            <div>
              IGST ({invoice.tax?.igstPercentage}
              %)
              <span className="float-right">₹{invoice.tax?.igstAmount}</span>
            </div>

            <hr />

            <div className="font-bold">
              Total Tax
              <span className="float-right">
                ₹{invoice.totalTax?.toLocaleString()}
              </span>
            </div>
          </div>
        </div>}

        <div className="bg-white rounded-xl shadow-sm p-6">
          <h2 className="text-xl font-semibold mb-5">Amount Summary</h2>

          <div className="space-y-4">
            <div>
              Subtotal
              <span className="float-right">
                ₹{invoice.subtotal?.toLocaleString()}
              </span>
            </div>

            {invoice.invoiceType !== "NON_GST" && <div>
              Tax
              <span className="float-right">
                ₹{invoice.totalTax?.toLocaleString()}
              </span>
            </div>}

            <hr />

            <div className="font-bold text-lg">
              Grand Total
              <span className="float-right">
                ₹{invoice.totalAmount?.toLocaleString()}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Payment */}

      <div className="bg-white rounded-xl shadow-sm p-6 mb-6">
        <h2 className="text-xl font-semibold mb-5">Payment Information</h2>

        <div className="grid md:grid-cols-2 gap-4">
          <p>
            <strong>Payment Method:</strong> {invoice.paymentMethod || "-"}
          </p>

          <p>
            <strong>Amount Paid:</strong> ₹
            {invoice.amountPaid?.toLocaleString()}
          </p>

          <p>
            <strong>Payment Date:</strong> {formatDate(invoice.paymentDate)}
          </p>

          <p>
            <strong>Transaction Ref:</strong>{" "}
            {invoice.transactionReference || "-"}
          </p>
        </div>
      </div>

      {/* Notes */}

      <div className="bg-white rounded-xl shadow-sm p-6 mb-6">
        <h2 className="text-xl font-semibold mb-5">Notes</h2>

        <p className="text-gray-700">{invoice.notes || "No notes available"}</p>
      </div>

      {/* Amount In Words */}

      <div className="bg-white rounded-xl shadow-sm p-6">
        <h2 className="text-xl font-semibold mb-5">Amount In Words</h2>

        <p className="text-gray-700">
          {invoice.amountInWords ||
            `Rupees ${numberToWords(invoice.totalAmount)} Only`}
        </p>
      </div>

      {(invoice.pdfFileName || invoice.pdfPath) && (
        <div className="bg-white rounded-xl shadow-sm p-6 mt-6">
          <h2 className="text-xl font-semibold mb-5">PDF Information</h2>

          <p>
            <strong>PDF File Name:</strong>{" "}
            {invoice.pdfFileName || "-"}
          </p>

          <p className="mt-2">
            <strong>PDF Path:</strong>{" "}
            {invoice.pdfPath || "-"}
          </p>
        </div>
      )}

      {Array.isArray(invoice.revisionHistory) && invoice.revisionHistory.length > 0 && (
        <div className="bg-white rounded-xl shadow-sm p-6 mt-6">
          <h2 className="text-xl font-semibold mb-4">Amount &amp; Tax Revision History</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-slate-600">
                  <th className="text-left py-2.5">Date</th>
                  <th className="text-left py-2.5">Previous Subtotal</th>
                  <th className="text-left py-2.5">New Subtotal</th>
                  <th className="text-left py-2.5">Previous Total</th>
                  <th className="text-left py-2.5">New Total</th>
                  <th className="text-left py-2.5">Reason</th>
                </tr>
              </thead>
              <tbody>
                {invoice.revisionHistory.map((rev, idx) => (
                  <tr key={rev._id || idx} className="border-b last:border-b-0">
                    <td className="py-2.5 whitespace-nowrap">
                      {formatTimestamp(rev.revisedAt, "-", true)}
                    </td>
                    <td className="py-2.5">
                      ₹{Number(rev.previousSubtotal ?? 0).toLocaleString("en-IN")}
                    </td>
                    <td className="py-2.5 font-medium">
                      ₹{Number(rev.newSubtotal ?? 0).toLocaleString("en-IN")}
                    </td>
                    <td className="py-2.5">
                      ₹{Number(rev.previousTotalAmount ?? 0).toLocaleString("en-IN")}
                    </td>
                    <td className="py-2.5 font-semibold text-blue-700">
                      ₹{Number(rev.newTotalAmount ?? 0).toLocaleString("en-IN")}
                    </td>
                    <td className="py-2.5 text-slate-600">
                      {rev.reason || "Invoice amount or tax updated"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {String(invoice._id) === String(id) &&
        (generatedFrom || generatedInvoices.length > 0) && (
        <div className="bg-white rounded-xl shadow-sm p-6 mt-6">
          <h2 className="text-xl font-semibold mb-4">Invoice Generation History</h2>

          {generatedFrom && (
            <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50/60 px-4 py-3 text-sm text-slate-800">
              <span className="font-medium text-slate-600">Generated from:</span>{" "}
              {generatedFrom.isAvailable ? (
                <button
                  type="button"
                  onClick={() => navigate(`/invoices/${generatedFrom._id}`)}
                  className="font-mono font-bold text-blue-700 hover:text-blue-900 hover:underline cursor-pointer"
                >
                  {generatedFrom.invoiceNumber}
                </button>
              ) : (
                <span className="font-medium text-slate-500 italic">
                  {generatedFrom.invoiceNumber
                    ? `${generatedFrom.invoiceNumber} (Deleted / unavailable)`
                    : "Original invoice (Deleted / unavailable)"}
                </span>
              )}
              {generatedFrom.invoiceDate && (
                <span className="ml-3 text-xs text-slate-500">
                  Date: {formatDate(generatedFrom.invoiceDate)}
                </span>
              )}
              {generatedFrom.totalAmount !== null &&
                generatedFrom.totalAmount !== undefined && (
                  <span className="ml-3 text-xs text-slate-500">
                    Amount: ₹
                    {Number(generatedFrom.totalAmount).toLocaleString("en-IN")}
                  </span>
                )}
            </div>
          )}

          {generatedInvoices.length > 0 && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
                Invoices Generated from {invoice.invoiceNumber} ({generatedInvoices.length})
              </p>
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {generatedInvoices.map((child) => (
                  <div
                    key={child._id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm hover:bg-slate-50"
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => navigate(`/invoices/${child._id}`)}
                        className="font-mono font-semibold text-blue-700 hover:text-blue-900 hover:underline cursor-pointer"
                      >
                        {child.invoiceNumber}
                      </button>
                      <span className="text-xs text-slate-500">
                        {formatDate(child.invoiceDate)}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-semibold text-slate-800">
                        ₹{Number(child.totalAmount || 0).toLocaleString("en-IN")}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-xs font-medium ${getPaymentStatusColor(
                          child.paymentStatus,
                        )}`}
                      >
                        {child.paymentStatus}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {showEditModal && (
        <EditInvoiceModal
          isOpen={showEditModal}
          onClose={() => setShowEditModal(false)}
          invoice={invoice}
          onUpdated={() => dispatch(fetchInvoiceById(id))}
        />
      )}

      {showGenerateNextModal && (
        <GenerateNextInvoiceModal
          isOpen={showGenerateNextModal}
          onClose={() => setShowGenerateNextModal(false)}
          sourceInvoice={invoice}
          onGenerated={(createdInvoice) => {
            if (createdInvoice?._id) {
              navigate(`/invoices/${createdInvoice._id}`);
            } else {
              dispatch(fetchInvoiceById(id));
            }
          }}
        />
      )}

      <DocumentPreviewModal
        isOpen={showPreview}
        onClose={() => setShowPreview(false)}
        title="Preview"
        iframeId="invoice-preview-iframe"
        iframeSrc={`${BASE_URL}/invoices/${id}/pdf?token=${token}`}
        iframeTitle="Invoice PDF Preview"
      />
    </div>
  );
}

export default InvoiceDetails;
