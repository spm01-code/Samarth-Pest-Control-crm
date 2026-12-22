import { createSlice, createAsyncThunk } from "@reduxjs/toolkit";

import {
  createQuotationAPI,
  fetchQuotationsAPI,
  fetchQuotationByIdAPI,
  fetchCustomerQuotationsAPI,
  updateQuotationAPI,
  deleteQuotationAPI,
  bulkDeleteQuotationsAPI,
} from "../API/quotationAPI";
import withFreshToken from "../utils/withFreshToken";

const normalizeSortArg = (arg, fallback = "newest") => {
  const raw = typeof arg === "string" ? arg : arg?.sortOrder;
  if (raw === "oldest" || raw === "newest") return raw;
  return fallback === "oldest" ? "oldest" : "newest";
};

const initialState = {
  quotations: [],
  quotation: null,
  sortOrder: "newest",
  activeListRequestId: null,
  loading: false,
  error: null,
};

// Create Quotation
export const createQuotation = createAsyncThunk(
  "quotation/createQuotation",
  async (quotationData, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        createQuotationAPI(quotationData, token),
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

// Fetch All Quotations
export const fetchQuotations = createAsyncThunk(
  "quotation/fetchQuotations",
  async (arg, thunkAPI) => {
    try {
      const sortOrder = normalizeSortArg(arg, thunkAPI.getState().quotation?.sortOrder);
      return await withFreshToken(thunkAPI, (token) =>
        fetchQuotationsAPI(token, sortOrder),
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

// Fetch Single Quotation
export const fetchQuotationById = createAsyncThunk(
  "quotation/fetchQuotationById",
  async (id, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        fetchQuotationByIdAPI(id, token),
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

// Fetch Customer Quotations
export const fetchCustomerQuotations = createAsyncThunk(
  "quotation/fetchCustomerQuotations",
  async (customerId, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        fetchCustomerQuotationsAPI(customerId, token),
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

// Update Quotation
export const updateQuotation = createAsyncThunk(
  "quotation/updateQuotation",
  async ({ id, quotationData }, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        updateQuotationAPI(id, quotationData, token),
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

// Delete Quotation
export const deleteQuotation = createAsyncThunk(
  "quotation/deleteQuotation",
  async (id, thunkAPI) => {
    try {
      await withFreshToken(thunkAPI, (token) => deleteQuotationAPI(id, token));

      return id;
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

// Bulk Delete Quotations
export const bulkDeleteQuotations = createAsyncThunk(
  "quotation/bulkDeleteQuotations",
  async (ids, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        bulkDeleteQuotationsAPI(ids, token),
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  },
);

const quotationSlice = createSlice({
  name: "quotation",

  initialState,

  reducers: {},

  extraReducers: (builder) => {
    builder

      // Create
      .addCase(createQuotation.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(createQuotation.fulfilled, (state, action) => {
        state.loading = false;
        if (state.sortOrder === "oldest") {
          state.quotations.push(action.payload.quotation);
        } else {
          state.quotations.unshift(action.payload.quotation);
        }
      })
      .addCase(createQuotation.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
      })

      // Fetch All
      .addCase(fetchQuotations.pending, (state, action) => {
        state.loading = true;
        state.error = null;
        state.activeListRequestId = action.meta.requestId;
        state.sortOrder = normalizeSortArg(action.meta.arg, state.sortOrder);
      })
      .addCase(fetchQuotations.fulfilled, (state, action) => {
        if (state.activeListRequestId && state.activeListRequestId !== action.meta.requestId) {
          return;
        }
        state.loading = false;
        state.quotations = action.payload.quotations;
      })
      .addCase(fetchQuotations.rejected, (state, action) => {
        if (state.activeListRequestId && state.activeListRequestId !== action.meta.requestId) {
          return;
        }
        state.loading = false;
        state.error = action.payload;
      })

      // Fetch One
      .addCase(fetchQuotationById.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(fetchQuotationById.fulfilled, (state, action) => {
        state.loading = false;
        state.quotation = action.payload.quotation;
      })
      .addCase(fetchQuotationById.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
      })

      // Fetch Customer Quotations
      .addCase(fetchCustomerQuotations.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(fetchCustomerQuotations.fulfilled, (state, action) => {
        state.loading = false;
        state.quotations = action.payload.quotations;
      })
      .addCase(fetchCustomerQuotations.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
      })

      // Update
      .addCase(updateQuotation.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(updateQuotation.fulfilled, (state, action) => {
        state.loading = false;

        const index = state.quotations.findIndex(
          (quotation) => quotation._id === action.payload.quotation._id,
        );

        if (index !== -1) {
          state.quotations[index] = action.payload.quotation;
        }

        state.quotation = action.payload.quotation;
      })
      .addCase(updateQuotation.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
      })

      // Delete
      .addCase(deleteQuotation.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(deleteQuotation.fulfilled, (state, action) => {
        state.loading = false;

        state.quotations = state.quotations.filter(
          (quotation) => quotation._id !== action.payload,
        );
      })
      .addCase(deleteQuotation.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
      })

      // Bulk Delete
      .addCase(bulkDeleteQuotations.fulfilled, (state, action) => {
        const deletedIds = action.payload?.deletedIds || [];
        if (deletedIds.length > 0) {
          const deletedSet = new Set(deletedIds.map(String));
          state.quotations = state.quotations.filter(
            (quotation) => !deletedSet.has(String(quotation._id)),
          );
        }
      });
  },
});

export default quotationSlice.reducer;
