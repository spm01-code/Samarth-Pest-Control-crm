import {
  createSlice,
  createAsyncThunk,
} from "@reduxjs/toolkit";

import {
  fetchEmployeesAPI,
  fetchEmployeeAPI,
  createEmployeeAPI,
  updateEmployeeAPI,
  deleteEmployeeAPI,
  bulkDeleteEmployeesAPI,
} from "../API/employeesAPI";
import withFreshToken from "../utils/withFreshToken";

const normalizeSortArg = (arg, fallback = "newest") => {
  const raw = typeof arg === "string" ? arg : arg?.sortOrder;
  if (raw === "oldest" || raw === "newest") return raw;
  return fallback === "oldest" ? "oldest" : "newest";
};

// FETCH ALL EMPLOYEES
export const fetchEmployees = createAsyncThunk(
  "employee/fetchEmployees",
  async (arg, thunkAPI) => {
    try {
      const sortOrder = normalizeSortArg(arg, thunkAPI.getState().employee?.sortOrder);
      return await withFreshToken(thunkAPI, (token) =>
        fetchEmployeesAPI(token, sortOrder)
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  }
);

// FETCH SINGLE EMPLOYEE
export const fetchEmployee = createAsyncThunk(
  "employee/fetchEmployee",
  async (id, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        fetchEmployeeAPI(id, token)
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  }
);

// CREATE EMPLOYEE
export const createEmployee = createAsyncThunk(
  "employee/createEmployee",
  async (employeeData, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        createEmployeeAPI(employeeData, token)
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  }
);

// UPDATE EMPLOYEE
export const updateEmployee = createAsyncThunk(
  "employee/updateEmployee",
  async ({ id, employeeData }, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        updateEmployeeAPI(id, employeeData, token)
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  }
);

// DELETE EMPLOYEE
export const deleteEmployee = createAsyncThunk(
  "employee/deleteEmployee",
  async (id, thunkAPI) => {
    try {
      await withFreshToken(thunkAPI, (token) =>
        deleteEmployeeAPI(id, token)
      );

      return id;
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  }
);

// BULK DELETE EMPLOYEES
export const bulkDeleteEmployees = createAsyncThunk(
  "employee/bulkDeleteEmployees",
  async (ids, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        bulkDeleteEmployeesAPI(ids, token)
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  }
);

const employeeSlice = createSlice({
  name: "employee",

  initialState: {
    employees: [],
    employee: null,
    sortOrder: "newest",
    activeListRequestId: null,
    loading: false,
    error: null,
  },

  reducers: {},

  extraReducers: (builder) => {
    builder

      // FETCH ALL
      .addCase(fetchEmployees.pending, (state, action) => {
        state.loading = true;
        state.error = null;
        state.activeListRequestId = action.meta.requestId;
        state.sortOrder = normalizeSortArg(action.meta.arg, state.sortOrder);
      })
      .addCase(
        fetchEmployees.fulfilled,
        (state, action) => {
          if (state.activeListRequestId && state.activeListRequestId !== action.meta.requestId) {
            return;
          }
          state.loading = false;
          state.employees = action.payload;
        }
      )
      .addCase(
        fetchEmployees.rejected,
        (state, action) => {
          if (state.activeListRequestId && state.activeListRequestId !== action.meta.requestId) {
            return;
          }
          state.loading = false;
          state.error = action.payload;
        }
      )

      // FETCH SINGLE
      .addCase(fetchEmployee.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(
        fetchEmployee.fulfilled,
        (state, action) => {
          state.loading = false;
          state.employee = action.payload;
        }
      )
      .addCase(
        fetchEmployee.rejected,
        (state, action) => {
          state.loading = false;
          state.error = action.payload;
        }
      )

      // CREATE
      .addCase(
        createEmployee.fulfilled,
        (state, action) => {
          if (state.sortOrder === "oldest") {
            state.employees.push(action.payload.employee);
          } else {
            state.employees.unshift(action.payload.employee);
          }
        }
      )

      // UPDATE
      .addCase(
        updateEmployee.fulfilled,
        (state, action) => {
          const updatedEmployee =
            action.payload.employee;

          const index =
            state.employees.findIndex(
              (emp) =>
                emp._id === updatedEmployee._id
            );

          if (index !== -1) {
            state.employees[index] =
              updatedEmployee;
          }

          state.employee =
            updatedEmployee;
        }
      )

      // DELETE
      .addCase(
        deleteEmployee.fulfilled,
        (state, action) => {
          state.employees =
            state.employees.filter(
              (emp) =>
                emp._id !== action.payload
            );

          if (
            state.employee?._id ===
            action.payload
          ) {
            state.employee = null;
          }
        }
      )

      // BULK DELETE EMPLOYEES
      .addCase(bulkDeleteEmployees.fulfilled, (state, action) => {
        const deletedIds = action.payload?.deletedIds || [];
        if (deletedIds.length > 0) {
          const deletedSet = new Set(deletedIds.map(String));
          state.employees = state.employees.filter(
            (emp) => !deletedSet.has(String(emp._id))
          );
        }
      });
  },
});

export default employeeSlice.reducer;