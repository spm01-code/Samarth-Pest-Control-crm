import Employee from "../model/employeeModel.js";
import Attendance from "../model/attendanceModel.js";
import Service from "../model/serviceModel.js";
import { executeBulkDelete } from "../utils/bulkDeleteHelper.js";
import { getCreatedAtSortSpec } from "../utils/sortHelper.js";

// Create Employee
export const createEmployee = async (req, res) => {
  try {
    const newEmployee = new Employee(req.body);

    await newEmployee.save();

    res.status(201).json({
      message: "Employee Created",
      employee: newEmployee,
    });
  } catch (error) {
    res.status(500).json({
      message: error.message,
    });
  }
};

// Get All Employees
export const getAllEmployees = async (req, res) => {
  try {
    const sortSpec = getCreatedAtSortSpec(req?.query?.sortOrder);
    const employees = await Employee.find().sort(sortSpec);

    res.status(200).json(employees);
  } catch (error) {
    res.status(500).json({
      message: error.message,
    });
  }
};

// Get Single Employee
export const getEmployee = async (req, res) => {
  try {
    const employee = await Employee.findById(req.params.id);

    if (!employee) {
      return res.status(404).json({
        message: "Employee Not Found",
      });
    }

    res.status(200).json(employee);
  } catch (error) {
    res.status(500).json({
      message: error.message,
    });
  }
};

// Update Employee
export const updateEmployee = async (req, res) => {
  try {
    const updatedEmployee = await Employee.findByIdAndUpdate(
      req.params.id,
      req.body,
      { returnDocument: "after" }
    );

    res.status(200).json({
      message: "Employee Updated",
      employee: updatedEmployee,
    });
  } catch (error) {
    res.status(500).json({
      message: error.message,
    });
  }
};

const validateEmployeeDeletion = async (employeeDoc) => {
  const hasAttendance = await Attendance.exists({ employee: employeeDoc._id });
  if (hasAttendance) {
    return {
      canDelete: false,
      label: employeeDoc.fullName || String(employeeDoc._id),
      reason: "Has recorded attendance history (mark inactive instead)",
    };
  }

  const hasServices = await Service.exists({
    $or: [
      { employee: employeeDoc._id },
      { "serviceOccurrences.employee": employeeDoc._id },
    ],
  });
  if (hasServices) {
    return {
      canDelete: false,
      label: employeeDoc.fullName || String(employeeDoc._id),
      reason: "Assigned to existing service records (mark inactive instead)",
    };
  }

  return { canDelete: true };
};

// Delete Employee
export const deleteEmployee = async (req, res) => {
  try {
    const existing = await Employee.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({
        message: "Employee Not Found",
      });
    }

    const check = await validateEmployeeDeletion(existing);
    if (!check.canDelete) {
      return res.status(400).json({
        message: check.reason,
      });
    }

    await Employee.findByIdAndDelete(req.params.id);

    res.status(200).json({
      message: "Employee Deleted",
    });
  } catch (error) {
    res.status(500).json({
      message: error.message,
    });
  }
};

// Bulk Delete Employees (protects attendance & service assignment history)
export const bulkDeleteEmployees = async (req, res) => {
  return executeBulkDelete({
    req,
    res,
    Model: Employee,
    moduleName: "Employees",
    entityLabel: "Employee",
    validateItem: validateEmployeeDeletion,
    performDelete: async (emp, session) => {
      await Employee.deleteOne({ _id: emp._id }, session ? { session } : {});
    },
  });
};
