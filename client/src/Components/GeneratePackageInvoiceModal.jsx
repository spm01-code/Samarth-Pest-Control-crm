import { useState } from "react";
import { createPortal } from "react-dom";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import { generatePackageInvoice } from "../slices/packageSlice";
import { useScrollLock } from "../hooks/useScrollLock";
import { toast } from "../utils/toast";
import { getErrorMessage } from "../utils/errorHandler";
import { HiOutlineXMark } from "react-icons/hi2";

function GeneratePackageInvoiceModal({ pkg, onClose }) {
  useScrollLock(true);
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { actionLoading } = useSelector((state) => state.package);

  const [formData, setFormData] = useState({
    invoiceType: "NON_GST",
    taxMode: "CGST_SGST",
    cgstPercentage: 9,
    sgstPercentage: 9,
    igstPercentage: 18,
    gstNumber: pkg?.customer?.gstNumber || pkg?.customerSnapshot?.gstNumber || "",
    hsnCode: "",
    sacCode: "",
    dueDate: "",
    billingPeriod: "",
    contractPeriod: "",
    workOrderNumber: "",
    workOrderDate: "",
    particulars: `${pkg?.packageName || ""} (${pkg?.packageReference || ""})`,
    premisesTreated: pkg?.customer?.address || pkg?.customerSnapshot?.address || "",
    notes: "",
  });

  const subtotal = Number(pkg?.totalAmount || 0);
  const isGst = formData.invoiceType === "GST";
  const cgstAmt =
    isGst && formData.taxMode === "CGST_SGST"
      ? (subtotal * Number(formData.cgstPercentage || 0)) / 100
      : 0;
  const sgstAmt =
    isGst && formData.taxMode === "CGST_SGST"
      ? (subtotal * Number(formData.sgstPercentage || 0)) / 100
      : 0;
  const igstAmt =
    isGst && formData.taxMode === "IGST"
      ? (subtotal * Number(formData.igstPercentage || 0)) / 100
      : 0;
  const grandTotal = subtotal + cgstAmt + sgstAmt + igstAmt;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (actionLoading) return;

    const payload = {
      invoiceType: formData.invoiceType,
      dueDate: formData.dueDate || undefined,
      billingPeriod: formData.billingPeriod || undefined,
      contractPeriod: formData.contractPeriod || "",
      workOrderNumber: formData.workOrderNumber || "",
      workOrderDate: formData.workOrderDate || undefined,
      gstNumber: isGst ? formData.gstNumber : "",
      hsnCode: isGst ? formData.hsnCode : "",
      sacCode: isGst ? formData.sacCode : "",
      particulars: formData.particulars,
      premisesTreated: formData.premisesTreated,
      notes: formData.notes,
      cgstPercentage:
        isGst && formData.taxMode === "CGST_SGST"
          ? Number(formData.cgstPercentage || 0)
          : 0,
      sgstPercentage:
        isGst && formData.taxMode === "CGST_SGST"
          ? Number(formData.sgstPercentage || 0)
          : 0,
      igstPercentage:
        isGst && formData.taxMode === "IGST"
          ? Number(formData.igstPercentage || 0)
          : 0,
    };

    try {
      const res = await dispatch(
        generatePackageInvoice({ id: pkg._id, invoiceData: payload }),
      ).unwrap();
      toast.success(
        `Consolidated Invoice ${res.invoice?.invoiceNumber || ""} generated`,
      );
      onClose();
      if (res.invoice?._id) {
        navigate(`/invoices/${res.invoice._id}`);
      }
    } catch (error) {
      toast.error(getErrorMessage(error, "Failed to generate package invoice"));
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Generate Consolidated Package Invoice
            </h2>
            <p className="text-xs text-slate-500">
              Creates one consolidated invoice for {pkg?.packageName} ({pkg?.packageReference}) covering all {pkg?.services?.length || 0} included services.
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

        <form onSubmit={handleSubmit} className="overflow-y-auto p-6 space-y-5">
          {/* Commercial Summary Box */}
          <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase text-indigo-700">
                Package Subtotal (Agreed Commercial Amount)
              </p>
              <p className="text-2xl font-bold text-slate-900 mt-0.5">
                ₹{subtotal.toLocaleString()}
              </p>
            </div>
            <div className="text-right">
              <p className="text-xs font-semibold uppercase text-indigo-700">
                Grand Total (After Tax)
              </p>
              <p className="text-2xl font-bold text-emerald-700 mt-0.5">
                ₹{grandTotal.toLocaleString(undefined, { maximumFractionDigits: 2 })}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Invoice Type
              </label>
              <select
                value={formData.invoiceType}
                onChange={(e) =>
                  setFormData((p) => ({ ...p, invoiceType: e.target.value }))
                }
                className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm bg-white"
              >
                <option value="NON_GST">Without GST (SPMJ)</option>
                <option value="GST">GST Tax Invoice (SPM)</option>
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Due Date
              </label>
              <input
                type="date"
                value={formData.dueDate}
                onChange={(e) =>
                  setFormData((p) => ({ ...p, dueDate: e.target.value }))
                }
                className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>

            {isGst && (
              <>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Tax Structure
                  </label>
                  <select
                    value={formData.taxMode}
                    onChange={(e) =>
                      setFormData((p) => ({ ...p, taxMode: e.target.value }))
                    }
                    className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm bg-white"
                  >
                    <option value="CGST_SGST">CGST + SGST (Intra-State)</option>
                    <option value="IGST">IGST (Inter-State)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Customer GST Number
                  </label>
                  <input
                    type="text"
                    value={formData.gstNumber}
                    onChange={(e) =>
                      setFormData((p) => ({ ...p, gstNumber: e.target.value }))
                    }
                    placeholder="Customer GSTIN"
                    className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>

                {formData.taxMode === "CGST_SGST" ? (
                  <>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        CGST (%)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={formData.cgstPercentage}
                        onChange={(e) =>
                          setFormData((p) => ({
                            ...p,
                            cgstPercentage: e.target.value,
                          }))
                        }
                        className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        SGST (%)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={formData.sgstPercentage}
                        onChange={(e) =>
                          setFormData((p) => ({
                            ...p,
                            sgstPercentage: e.target.value,
                          }))
                        }
                        className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm"
                      />
                    </div>
                  </>
                ) : (
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">
                      IGST (%)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={formData.igstPercentage}
                      onChange={(e) =>
                        setFormData((p) => ({
                          ...p,
                          igstPercentage: e.target.value,
                        }))
                      }
                      className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                )}
              </>
            )}

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Billing Period
              </label>
              <input
                type="text"
                value={formData.billingPeriod}
                onChange={(e) =>
                  setFormData((p) => ({ ...p, billingPeriod: e.target.value }))
                }
                placeholder="e.g. April 2026 - March 2027"
                className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Premises Treated
              </label>
              <input
                type="text"
                value={formData.premisesTreated}
                onChange={(e) =>
                  setFormData((p) => ({ ...p, premisesTreated: e.target.value }))
                }
                className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Particulars
            </label>
            <input
              type="text"
              value={formData.particulars}
              onChange={(e) =>
                setFormData((p) => ({ ...p, particulars: e.target.value }))
              }
              className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm"
            />
          </div>

          {/* Included Services Preview */}
          <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50">
            <p className="text-xs font-semibold uppercase text-slate-600 mb-2">
              Services Listed on Invoice ({pkg?.services?.length || 0})
            </p>
            <div className="space-y-1.5 max-h-36 overflow-y-auto">
              {(pkg?.services || []).map((s, idx) => (
                <div
                  key={s._id || idx}
                  className="text-xs flex items-center justify-between bg-white border border-slate-200/80 rounded-lg px-3 py-1.5"
                >
                  <span className="font-medium text-slate-800">
                    {idx + 1}. {s.serviceName}
                  </span>
                  <span className="capitalize text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded font-medium">
                    {s.frequency}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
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
              className="px-6 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
            >
              {actionLoading ? "Generating..." : "Generate Consolidated Invoice"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

export default GeneratePackageInvoiceModal;
