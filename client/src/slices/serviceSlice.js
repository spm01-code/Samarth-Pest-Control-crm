import { createSlice, createAsyncThunk } from "@reduxjs/toolkit";

import {
  fetchServicesAPI,
  fetchServiceAPI,
  createServiceAPI,
  updateServiceAPI,
  deleteServiceAPI,
  bulkDeleteServicesAPI,
  recordServicePaymentAPI,
  updateServicePaymentAPI,
  deleteServicePaymentAPI,
  updateServiceUpcomingDateAPI,
} from "../API/serviceAPI";
import withFreshToken from "../utils/withFreshToken";

const normalizeSortArg = (arg, fallback = "newest") => {
  const raw = typeof arg === "string" ? arg : arg?.sortOrder;
  if (raw === "oldest" || raw === "newest") return raw;
  return fallback === "oldest" ? "oldest" : "newest";
};

// Get All Services
export const fetchServices = createAsyncThunk(
  "services/fetchServices",
  async (arg, thunkAPI) => {
    try {
      const sortOrder = normalizeSortArg(arg, thunkAPI.getState().services?.sortOrder);
      return await withFreshToken(thunkAPI, (token) =>
        fetchServicesAPI(token, sortOrder),
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

// Get Single Service
export const fetchService = createAsyncThunk(
  "services/fetchService",
  async (id, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        fetchServiceAPI(id, token),
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

// Create Service
export const createService = createAsyncThunk(
  "services/createService",
  async (serviceData, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        createServiceAPI(serviceData, token),
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

// Update Service
export const updateService = createAsyncThunk(
  "services/updateService",
  async ({ id, serviceData }, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        updateServiceAPI(id, serviceData, token),
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

// Delete Service
export const deleteService = createAsyncThunk(
  "services/deleteService",
  async (id, thunkAPI) => {
    try {
      await withFreshToken(thunkAPI, (token) => deleteServiceAPI(id, token));
      return id;
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

// Record Service Payment
export const recordServicePayment = createAsyncThunk(
  "services/recordServicePayment",
  async ({ id, paymentData }, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        recordServicePaymentAPI(id, paymentData, token)
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

// Update Service Payment
export const updateServicePayment = createAsyncThunk(
  "services/updateServicePayment",
  async ({ id, paymentId, paymentData }, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        updateServicePaymentAPI(id, paymentId, paymentData, token)
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

// Delete Service Payment
export const deleteServicePayment = createAsyncThunk(
  "services/deleteServicePayment",
  async ({ id, paymentId }, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        deleteServicePaymentAPI(id, paymentId, token)
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

// Update Individual Upcoming Service Date
export const updateServiceUpcomingDate = createAsyncThunk(
  "services/updateServiceUpcomingDate",
  async ({ id, index, newDate }, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        updateServiceUpcomingDateAPI(id, { index, newDate }, token)
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

// Bulk Delete Services
export const bulkDeleteServices = createAsyncThunk(
  "services/bulkDeleteServices",
  async (ids, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        bulkDeleteServicesAPI(ids, token)
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

const serviceSlice = createSlice({
  name: "services",
  initialState: {
    services: [],
    service: null,
    sortOrder: "newest",
    activeListRequestId: null,
    loading: false,
    serviceLoading: false,
    error: null,
  },

  reducers: {},

  extraReducers: (builder) => {
    builder

      // Fetch All
      .addCase(fetchServices.pending, (state, action) => {
        state.loading = true;
        state.error = null;
        state.activeListRequestId = action.meta.requestId;
        state.sortOrder = normalizeSortArg(action.meta.arg, state.sortOrder);
      })
      .addCase(fetchServices.fulfilled, (state, action) => {
        if (state.activeListRequestId && state.activeListRequestId !== action.meta.requestId) {
          return;
        }
        state.loading = false;
        state.services = Array.isArray(action.payload)
          ? action.payload
          : action.payload.services || [];
        state.error = null;
      })
      .addCase(fetchServices.rejected, (state, action) => {
        if (state.activeListRequestId && state.activeListRequestId !== action.meta.requestId) {
          return;
        }
        state.loading = false;
        state.services = [];
        state.error = action.payload;
      })

      // Fetch One
      .addCase(fetchService.pending, (state) => {
        state.serviceLoading = true;
        state.error = null;
      })
      .addCase(fetchService.fulfilled, (state, action) => {
        state.serviceLoading = false;
        state.service = action.payload;
        state.error = null;
      })
      .addCase(fetchService.rejected, (state, action) => {
        state.serviceLoading = false;
        state.service = null;
        state.error = action.payload;
      })

      // Create
      .addCase(createService.fulfilled, (state, action) => {
        if (state.sortOrder === "oldest") {
          state.services.push(action.payload.service);
        } else {
          state.services.unshift(action.payload.service);
        }
      })

      // Update
      .addCase(updateService.fulfilled, (state, action) => {
        const updatedService = action.payload.service;

        const index = state.services.findIndex(
          (service) => service._id === updatedService._id,
        );

        if (index !== -1) {
          state.services[index] = updatedService;
        }

        state.service = updatedService;
      })

      // Delete
      .addCase(deleteService.fulfilled, (state, action) => {
        state.services = state.services.filter(
          (service) => service._id !== action.payload,
        );
      })

      // Record Payment
      .addCase(recordServicePayment.fulfilled, (state, action) => {
        const updatedService = action.payload.service;
        if (updatedService) {
          const index = state.services.findIndex(
            (service) => service._id === updatedService._id,
          );
          if (index !== -1) {
            state.services[index] = updatedService;
          }
          state.service = updatedService;
        }
      })

      // Update Payment
      .addCase(updateServicePayment.fulfilled, (state, action) => {
        const updatedService = action.payload.service;
        if (updatedService) {
          const index = state.services.findIndex(
            (service) => service._id === updatedService._id,
          );
          if (index !== -1) {
            state.services[index] = updatedService;
          }
          state.service = updatedService;
        }
      })

      // Delete Payment
      .addCase(deleteServicePayment.fulfilled, (state, action) => {
        const updatedService = action.payload.service;
        if (updatedService) {
          const index = state.services.findIndex(
            (service) => service._id === updatedService._id,
          );
          if (index !== -1) {
            state.services[index] = updatedService;
          }
          state.service = updatedService;
        }
      })

      // Update Upcoming Service Date
      .addCase(updateServiceUpcomingDate.fulfilled, (state, action) => {
        const updatedService = action.payload.service;
        if (updatedService) {
          const index = state.services.findIndex(
            (service) => service._id === updatedService._id,
          );
          if (index !== -1) {
            state.services[index] = updatedService;
          }
          state.service = updatedService;
        }
      })

      // Bulk Delete Services
      .addCase(bulkDeleteServices.fulfilled, (state, action) => {
        const deletedIds = action.payload?.deletedIds || [];
        if (deletedIds.length > 0) {
          const deletedSet = new Set(deletedIds.map(String));
          state.services = state.services.filter(
            (service) => !deletedSet.has(String(service._id)),
          );
        }
      });
  },
});

export default serviceSlice.reducer;
