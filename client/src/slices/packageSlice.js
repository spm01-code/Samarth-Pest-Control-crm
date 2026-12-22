import { createSlice, createAsyncThunk } from "@reduxjs/toolkit";
import {
  fetchPackagesAPI,
  fetchPackageByIdAPI,
  createPackageAPI,
  updatePackageAPI,
  addServicesToPackageAPI,
  removeServiceFromPackageAPI,
  deletePackageAPI,
  generatePackageInvoiceAPI,
} from "../API/packageAPI";
import withFreshToken from "../utils/withFreshToken";

const normalizeSortArg = (raw, fallback = "newest") => {
  if (raw === "oldest" || raw === "newest") return raw;
  return fallback === "oldest" ? "oldest" : "newest";
};

export const fetchPackages = createAsyncThunk(
  "packages/fetchPackages",
  async (params = {}, thunkAPI) => {
    try {
      const sortOrder = normalizeSortArg(
        params.sortOrder,
        thunkAPI.getState().package?.sortOrder,
      );
      return await withFreshToken(thunkAPI, (token) =>
        fetchPackagesAPI({ ...params, sortOrder }, token),
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

export const fetchCustomerPackages = createAsyncThunk(
  "packages/fetchCustomerPackages",
  async (customerId, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        fetchPackagesAPI(
          { customerId, includeArchived: "true", limit: 200 },
          token,
        ),
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

export const fetchPackageById = createAsyncThunk(
  "packages/fetchPackageById",
  async (id, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        fetchPackageByIdAPI(id, token),
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

export const createPackage = createAsyncThunk(
  "packages/createPackage",
  async (packageData, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        createPackageAPI(packageData, token),
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

export const updatePackage = createAsyncThunk(
  "packages/updatePackage",
  async ({ id, packageData }, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        updatePackageAPI(id, packageData, token),
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

export const addServicesToPackage = createAsyncThunk(
  "packages/addServicesToPackage",
  async ({ id, services }, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        addServicesToPackageAPI(id, services, token),
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

export const removeServiceFromPackage = createAsyncThunk(
  "packages/removeServiceFromPackage",
  async ({ id, serviceId }, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        removeServiceFromPackageAPI(id, serviceId, token),
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

export const deletePackage = createAsyncThunk(
  "packages/deletePackage",
  async (id, thunkAPI) => {
    try {
      const res = await withFreshToken(thunkAPI, (token) =>
        deletePackageAPI(id, token),
      );
      return { id, ...res };
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

export const generatePackageInvoice = createAsyncThunk(
  "packages/generatePackageInvoice",
  async ({ id, invoiceData }, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        generatePackageInvoiceAPI(id, invoiceData, token),
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

const packageSlice = createSlice({
  name: "package",
  initialState: {
    list: [],
    customerPackages: [],
    customerPackagesCustomerId: null,
    customerPackagesLoading: false,
    customerPackagesError: null,
    pagination: {
      total: 0,
      page: 1,
      limit: 50,
      totalPages: 1,
    },
    currentPackage: null,
    sortOrder: "newest",
    activeListRequestId: null,
    loading: false,
    detailLoading: false,
    actionLoading: false,
    error: null,
  },
  reducers: {
    clearCurrentPackage: (state) => {
      state.currentPackage = null;
    },
    setPackageSortOrder: (state, action) => {
      state.sortOrder = normalizeSortArg(action.payload, "newest");
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchPackages.pending, (state, action) => {
        state.loading = true;
        state.error = null;
        state.activeListRequestId = action.meta.requestId;
        state.sortOrder = normalizeSortArg(
          action.meta.arg?.sortOrder,
          state.sortOrder,
        );
      })
      .addCase(fetchPackages.fulfilled, (state, action) => {
        if (
          state.activeListRequestId &&
          state.activeListRequestId !== action.meta.requestId
        ) {
          return;
        }
        state.loading = false;
        state.list = action.payload?.packages || [];
        if (action.payload?.pagination) {
          state.pagination = action.payload.pagination;
        }
      })
      .addCase(fetchPackages.rejected, (state, action) => {
        if (
          state.activeListRequestId &&
          state.activeListRequestId !== action.meta.requestId
        ) {
          return;
        }
        state.loading = false;
        state.error = action.payload || "Failed to load packages";
      })

      .addCase(fetchCustomerPackages.pending, (state, action) => {
        state.customerPackagesLoading = true;
        state.customerPackagesError = null;
        if (state.customerPackagesCustomerId !== action.meta.arg) {
          state.customerPackages = [];
          state.customerPackagesCustomerId = action.meta.arg;
        }
      })
      .addCase(fetchCustomerPackages.fulfilled, (state, action) => {
        state.customerPackagesLoading = false;
        state.customerPackages = action.payload?.packages || [];
        state.customerPackagesCustomerId = action.meta.arg;
      })
      .addCase(fetchCustomerPackages.rejected, (state, action) => {
        state.customerPackagesLoading = false;
        state.customerPackagesError =
          action.payload || "Failed to load customer packages";
      })

      .addCase(fetchPackageById.pending, (state) => {
        state.detailLoading = true;
        state.error = null;
      })
      .addCase(fetchPackageById.fulfilled, (state, action) => {
        state.detailLoading = false;
        state.currentPackage = action.payload?.package || null;
      })
      .addCase(fetchPackageById.rejected, (state, action) => {
        state.detailLoading = false;
        state.error = action.payload || "Failed to load package";
      })

      .addCase(createPackage.pending, (state) => {
        state.actionLoading = true;
      })
      .addCase(createPackage.fulfilled, (state, action) => {
        state.actionLoading = false;
        if (action.payload?.package) {
          const created = action.payload.package;
          const createdCustId =
            typeof created.customer === "object"
              ? created.customer?._id
              : created.customer;
          if (state.sortOrder === "oldest") {
            state.list.push(created);
          } else {
            state.list.unshift(created);
          }
          if (
            state.customerPackagesCustomerId &&
            String(createdCustId) === String(state.customerPackagesCustomerId)
          ) {
            state.customerPackages.unshift(created);
          }
          state.currentPackage = created;
        }
      })
      .addCase(createPackage.rejected, (state) => {
        state.actionLoading = false;
      })

      .addCase(updatePackage.pending, (state) => {
        state.actionLoading = true;
      })
      .addCase(updatePackage.fulfilled, (state, action) => {
        state.actionLoading = false;
        const updated = action.payload?.package;
        if (updated) {
          state.currentPackage = updated;
          state.list = state.list.map((p) =>
            p._id === updated._id ? updated : p,
          );
          state.customerPackages = state.customerPackages.map((p) =>
            p._id === updated._id ? updated : p,
          );
        }
      })
      .addCase(updatePackage.rejected, (state) => {
        state.actionLoading = false;
      })

      .addCase(addServicesToPackage.pending, (state) => {
        state.actionLoading = true;
      })
      .addCase(addServicesToPackage.fulfilled, (state, action) => {
        state.actionLoading = false;
        const updated = action.payload?.package;
        if (updated) {
          state.currentPackage = updated;
          state.list = state.list.map((p) =>
            p._id === updated._id ? updated : p,
          );
          state.customerPackages = state.customerPackages.map((p) =>
            p._id === updated._id ? updated : p,
          );
        }
      })
      .addCase(addServicesToPackage.rejected, (state) => {
        state.actionLoading = false;
      })

      .addCase(removeServiceFromPackage.pending, (state) => {
        state.actionLoading = true;
      })
      .addCase(removeServiceFromPackage.fulfilled, (state, action) => {
        state.actionLoading = false;
        const updated = action.payload?.package;
        if (updated) {
          state.currentPackage = updated;
          state.list = state.list.map((p) =>
            p._id === updated._id ? updated : p,
          );
          state.customerPackages = state.customerPackages.map((p) =>
            p._id === updated._id ? updated : p,
          );
        }
      })
      .addCase(removeServiceFromPackage.rejected, (state) => {
        state.actionLoading = false;
      })

      .addCase(deletePackage.fulfilled, (state, action) => {
        const { id, mode, package: updatedPkg } = action.payload || {};
        if (mode === "deleted") {
          state.list = state.list.filter((p) => p._id !== id);
          state.customerPackages = state.customerPackages.filter(
            (p) => p._id !== id,
          );
          if (state.currentPackage?._id === id) {
            state.currentPackage = null;
          }
        } else if (updatedPkg) {
          state.list = state.list.map((p) =>
            p._id === id ? { ...p, ...updatedPkg } : p,
          );
          state.customerPackages = state.customerPackages.map((p) =>
            p._id === id ? { ...p, ...updatedPkg } : p,
          );
          if (state.currentPackage?._id === id) {
            state.currentPackage = {
              ...state.currentPackage,
              ...updatedPkg,
            };
          }
        }
      })

      .addCase(generatePackageInvoice.fulfilled, (state, action) => {
        const inv = action.payload?.invoice;
        if (inv && state.currentPackage) {
          const existing = Array.isArray(state.currentPackage.invoices)
            ? state.currentPackage.invoices
            : [];
          state.currentPackage.invoices = [inv, ...existing];
        }
      });
  },
});

export const { clearCurrentPackage, setPackageSortOrder } = packageSlice.actions;
export default packageSlice.reducer;
