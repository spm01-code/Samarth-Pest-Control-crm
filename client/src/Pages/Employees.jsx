import { useEffect, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { fetchEmployees, bulkDeleteEmployees } from "../slices/employeeSlice";
import { useNavigate } from "react-router-dom";
import CreateEmployeeModel from "../Components/CreateEmployeeModel";
import { FaPlus } from "react-icons/fa";
import TooltipCell from "../Components/TooltipCell";
import SortOrderSelect from "../Components/SortOrderSelect";
import usePermission from "../hooks/usePermission";
import useBulkSelection from "../hooks/useBulkSelection";
import {
  BulkSelectControls,
  BulkDeleteConfirmModal,
} from "../Components/BulkActionBar";
import { notifyBulkDeleteResult } from "../utils/bulkDeleteToast";
import { toast } from "../utils/toast";
import { getErrorMessage } from "../utils/errorHandler";

function Employees() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { isAdmin } = usePermission();

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [showBulkConfirm, setShowBulkConfirm] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);

  const { employees, loading, error, sortOrder = "newest" } = useSelector((state) => state.employee);

  const [search, setSearch] = useState("");

  useEffect(() => {
    dispatch(fetchEmployees());
  }, [dispatch]);

  const employeeList = Array.isArray(employees) ? employees : [];

  const filteredEmployees = employeeList.filter((employee) =>
    employee.fullName?.toLowerCase().includes(search.toLowerCase()),
  );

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
  } = useBulkSelection(filteredEmployees);

  const handleConfirmBulkDelete = async () => {
    if (isBulkDeleting || selectedCount === 0) return;
    try {
      setIsBulkDeleting(true);
      const res = await dispatch(bulkDeleteEmployees(selectedIds)).unwrap();
      notifyBulkDeleteResult(res, "employees");
      setShowBulkConfirm(false);
      exitSelectionMode();
      dispatch(fetchEmployees());
    } catch (err) {
      toast.error(getErrorMessage(err, "Failed to delete selected employees."));
    } finally {
      setIsBulkDeleting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f5f7fb] p-4 sm:p-6 lg:p-8">
      <div className="mb-7 flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-slate-900">Employees</h1>
          <p className="text-slate-500 mt-1">Manage employee records and roles</p>
        </div>
        <button
          className="right-6 bg-blue-800/80 text-white hover:bg-blue-600 px-6 py-3 rounded-xl shadow-lg flex items-center gap-2 cursor-pointer"
          onClick={() => setIsCreateOpen(true)}
        >
          <FaPlus />Add Employee
        </button>
      </div>
      {/* Stats */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
        {[
          {
            key: "total",
            label: "Total Employees",
            count: employeeList.length,
            color: "text-slate-900",
            background: "bg-slate-50 border-slate-100",
          },
          {
            key: "workers",
            label: "Workers",
            count: employeeList.filter((e) => e.role === "worker" || e.role === "technician").length,
            color: "text-green-700",
            background: "bg-green-50 border-green-100",
          },
          {
            key: "sales",
            label: "Sales Team",
            count: employeeList.filter((e) => e.role === "sales").length,
            color: "text-amber-700",
            background: "bg-amber-50 border-amber-100",
          },
          {
            key: "office",
            label: "Office Staff",
            count: employeeList.filter((e) => e.role === "office-staff").length,
            color: "text-blue-700",
            background: "bg-blue-50 border-blue-100",
          },
        ].map((card) => (
          <button
            key={card.key}
            type="button"
            className={`border rounded-2xl p-6 text-left shadow-sm transition hover:shadow-md ${card.background}`}
          >
            <p className="text-sm font-medium text-slate-600">{card.label}</p>
            <p className={`text-5xl font-bold mt-2 ${card.color}`}>{card.count}</p>
            <p className="text-xs text-slate-500 mt-2">Click to view</p>
          </button>
        ))}
      </div>

      {/* Search, Sort & Bulk Actions */}
      <div className="bg-white rounded-xl p-3 mb-4 shadow-md shadow-blue-600/15 border border-blue-600/30 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1 min-w-0">
          <input
            type="text"
            placeholder="Search Employee..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="flex-1 bg-white rounded-lg px-3 py-2 outline-none border border-slate-200 focus:border-blue-500 text-sm"
          />
          <SortOrderSelect
            id="employees-sort-order"
            value={sortOrder}
            onChange={(nextOrder) => {
              if (nextOrder === sortOrder) return;
              dispatch(fetchEmployees(nextOrder));
            }}
          />
        </div>
        {isAdmin && (
          <BulkSelectControls
            selectionMode={selectionMode}
            selectedCount={selectedCount}
            totalVisibleCount={filteredEmployees.length}
            allVisibleSelected={allVisibleSelected}
            showSelectAllButton={true}
            onEnterSelectionMode={enterSelectionMode}
            onExitSelectionMode={exitSelectionMode}
            onToggleAllVisible={toggleAllVisible}
            onDeleteSelected={() => setShowBulkConfirm(true)}
          />
        )}
      </div>

      {/* Loading */}
      {loading && (
        <div className="bg-white p-4 rounded-xl shadow">
          Loading employees...
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 p-4 rounded-xl shadow mb-4">
          {error}
        </div>
      )}

      {/* Employee List */}
      {!loading && !error && (
        <div className="space-y-3">
          {filteredEmployees.length === 0 && (
            <div className="bg-white p-6 rounded-xl shadow-sm text-center text-slate-500 font-medium">
              No employees found.
            </div>
          )}

          {filteredEmployees.map((employee) => {
            const isSelected = selectedSet.has(String(employee._id));
            return (
              <div
                key={employee._id}
                className={`bg-white rounded-xl shadow-sm border p-4 flex items-center justify-between cursor-pointer hover:bg-slate-50 transition ${
                  isSelected ? "border-blue-400 bg-blue-50/50" : "border-slate-200/80"
                }`}
                onClick={() =>
                  selectionMode
                    ? toggleOne(employee._id)
                    : navigate(`/employees/${employee._id}`)
                }
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  {selectionMode && (
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleOne(employee._id)}
                      onClick={(e) => e.stopPropagation()}
                      aria-label={`Select ${employee.fullName}`}
                      className="w-4 h-4 rounded border-slate-300 text-blue-600 cursor-pointer shrink-0"
                    />
                  )}
                  <div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-500 to-blue-800/80 text-white flex items-center justify-center font-semibold text-sm shrink-0">
                    {employee.fullName?.charAt(0)?.toUpperCase()}
                  </div>

                  <div className="flex flex-col min-w-0">
                    <TooltipCell value={employee.fullName} maxWidth="max-w-[240px] sm:max-w-[360px]" className="font-semibold text-slate-900 text-sm" />
                    <TooltipCell value={employee.email} maxWidth="max-w-[220px] sm:max-w-[320px]" className="text-xs text-slate-500" />
                  </div>
                </div>

                <span
                  className={`px-3 py-1 rounded-full text-xs font-semibold capitalize shrink-0 ml-3 ${
                    employee.status === "active"
                      ? "bg-green-100 text-green-700"
                      : "bg-red-100 text-red-700"
                  }`}
                >
                  {employee.status || "Active"}
                </span>
              </div>
            );
          })}
        </div>
      )}

      <CreateEmployeeModel
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
      />

      <BulkDeleteConfirmModal
        isOpen={showBulkConfirm}
        onClose={() => setShowBulkConfirm(false)}
        onConfirm={handleConfirmBulkDelete}
        count={selectedCount}
        entityLabel="employee"
        entityPlural="employees"
        description="Employees with recorded attendance or assigned services will be skipped automatically to protect HR and service history."
        isDeleting={isBulkDeleting}
      />
    </div>
  );
}

export default Employees;
