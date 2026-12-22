import {
  createSlice,
  createAsyncThunk,
} from "@reduxjs/toolkit";

import {
  createInvoiceAPI,
  generateNextInvoiceAPI,
  fetchInvoicesAPI,
  fetchInvoiceByIdAPI,
  updateInvoiceAPI,
  deleteInvoiceAPI,
  bulkDeleteInvoicesAPI,
} from "../API/invoiceAPI";
import withFreshToken from "../utils/withFreshToken";

// =====================
// Create Invoice
// =====================

export const createInvoice =
  createAsyncThunk(
    "invoice/createInvoice",
    async (
      invoiceData,
      thunkAPI
    ) => {
      try {
        return await withFreshToken(thunkAPI, (token) =>
          createInvoiceAPI(invoiceData, token)
        );
      } catch (error) {
        return thunkAPI.rejectWithValue(
          error.message
        );
      }
    }
  );

// =====================
// Get All Invoices
// =====================

const normalizeSortArg = (arg, fallback = "newest") => {
  const raw = typeof arg === "string" ? arg : arg?.sortOrder;
  if (raw === "oldest" || raw === "newest") return raw;
  return fallback === "oldest" ? "oldest" : "newest";
};

export const fetchInvoices =
  createAsyncThunk(
    "invoice/fetchInvoices",
    async (arg, thunkAPI) => {
      try {
        const sortOrder = normalizeSortArg(arg, thunkAPI.getState().invoice?.sortOrder);
        return await withFreshToken(thunkAPI, (token) =>
          fetchInvoicesAPI(token, sortOrder)
        );
      } catch (error) {
        return thunkAPI.rejectWithValue(
          error.message
        );
      }
    }
  );

// =====================
// Get Invoice By Id
// =====================

export const fetchInvoiceById =
  createAsyncThunk(
    "invoice/fetchInvoiceById",
    async (
      id,
      thunkAPI
    ) => {
      try {
        return await withFreshToken(thunkAPI, (token) =>
          fetchInvoiceByIdAPI(id, token)
        );
      } catch (error) {
        return thunkAPI.rejectWithValue(
          error.message
        );
      }
    }
  );

// =====================
// Update Invoice
// =====================

export const updateInvoice =
  createAsyncThunk(
    "invoice/updateInvoice",
    async (
      { id, invoiceData },
      thunkAPI
    ) => {
      try {
        return await withFreshToken(thunkAPI, (token) =>
          updateInvoiceAPI(id, invoiceData, token)
        );
      } catch (error) {
        return thunkAPI.rejectWithValue(
          error.message
        );
      }
    }
  );

// =====================
// Delete Invoice
// =====================

export const deleteInvoice =
  createAsyncThunk(
    "invoice/deleteInvoice",
    async (
      id,
      thunkAPI
    ) => {
      try {
        await withFreshToken(thunkAPI, (token) =>
          deleteInvoiceAPI(id, token)
        );

        return id;
      } catch (error) {
        return thunkAPI.rejectWithValue(
          error.message
        );
      }
    }
  );

// =====================
// Generate Next Invoice
// =====================

export const generateNextInvoice = createAsyncThunk(
  "invoice/generateNextInvoice",
  async ({ sourceInvoiceId, payload }, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        generateNextInvoiceAPI(sourceInvoiceId, payload, token)
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  }
);

// =====================
// Bulk Delete Invoices
// =====================

export const bulkDeleteInvoices = createAsyncThunk(
  "invoice/bulkDeleteInvoices",
  async (ids, thunkAPI) => {
    try {
      return await withFreshToken(thunkAPI, (token) =>
        bulkDeleteInvoicesAPI(ids, token)
      );
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  }
);

const invoiceSlice = createSlice({
  name: "invoice",

  initialState: {
    invoices: [],
    invoice: null,
    generatedFrom: null,
    generatedInvoices: [],
    sortOrder: "newest",
    activeListRequestId: null,
    loading: false,
    error: null,
  },

  reducers: {
    clearInvoiceError: (state) => {
      state.error = null;
    },

    clearSelectedInvoice: (
      state
    ) => {
      state.invoice = null;
      state.generatedFrom = null;
      state.generatedInvoices = [];
    },
  },

  extraReducers: (builder) => {
    builder

      // =====================
      // Create Invoice
      // =====================

      .addCase(
        createInvoice.pending,
        (state) => {
          state.loading = true;
          state.error = null;
        }
      )

      .addCase(
        createInvoice.fulfilled,
        (state, action) => {
          state.loading = false;

          if (state.sortOrder === "oldest") {
            state.invoices.push(action.payload.invoice);
          } else {
            state.invoices.unshift(action.payload.invoice);
          }
        }
      )

      .addCase(
        createInvoice.rejected,
        (state, action) => {
          state.loading = false;
          state.error = action.payload;
        }
      )

      // =====================
      // Fetch Invoices
      // =====================

      .addCase(
        fetchInvoices.pending,
        (state, action) => {
          state.loading = true;
          state.error = null;
          state.activeListRequestId = action.meta.requestId;
          state.sortOrder = normalizeSortArg(action.meta.arg, state.sortOrder);
        }
      )

      .addCase(
        fetchInvoices.fulfilled,
        (state, action) => {
          if (state.activeListRequestId && state.activeListRequestId !== action.meta.requestId) {
            return;
          }
          state.loading = false;
          state.invoices =
            action.payload.invoices;
        }
      )

      .addCase(
        fetchInvoices.rejected,
        (state, action) => {
          if (state.activeListRequestId && state.activeListRequestId !== action.meta.requestId) {
            return;
          }
          state.loading = false;
          state.error = action.payload;
        }
      )

      // =====================
      // Fetch Invoice By Id
      // =====================

      .addCase(
        fetchInvoiceById.pending,
        (state) => {
          state.loading = true;
          state.error = null;
          state.generatedFrom = null;
          state.generatedInvoices = [];
        }
      )

      .addCase(
        fetchInvoiceById.fulfilled,
        (state, action) => {
          state.loading = false;
          state.invoice =
            action.payload.invoice;
          state.generatedFrom =
            action.payload.generatedFrom || null;
          state.generatedInvoices = Array.isArray(action.payload.generatedInvoices)
            ? action.payload.generatedInvoices
            : [];
        }
      )

      .addCase(
        generateNextInvoice.pending,
        (state) => {
          state.error = null;
        }
      )

      .addCase(
        generateNextInvoice.fulfilled,
        (state, action) => {
          const newInvoice = action.payload?.invoice;
          if (newInvoice?._id) {
            const exists = state.invoices.some(
              (inv) => String(inv._id) === String(newInvoice._id)
            );
            if (!exists) {
              if (state.sortOrder === "oldest") {
                state.invoices.push(newInvoice);
              } else {
                state.invoices.unshift(newInvoice);
              }
            }
          }
        }
      )

      .addCase(
        generateNextInvoice.rejected,
        (state, action) => {
          state.error = action.payload;
        }
      )

      .addCase(
        fetchInvoiceById.rejected,
        (state, action) => {
          state.loading = false;
          state.error = action.payload;
          state.generatedFrom = null;
          state.generatedInvoices = [];
        }
      )

      // =====================
      // Update Invoice
      // =====================

      .addCase(
        updateInvoice.pending,
        (state) => {
          state.loading = true;
          state.error = null;
        }
      )

      .addCase(
        updateInvoice.fulfilled,
        (state, action) => {
          state.loading = false;

          const updatedInvoice =
            action.payload.invoice;

          state.invoice =
            updatedInvoice;

          state.invoices =
            state.invoices.map((invoice) =>
              invoice._id ===
              updatedInvoice._id
                ? updatedInvoice
                : invoice
            );
        }
      )

      .addCase(
        updateInvoice.rejected,
        (state, action) => {
          state.loading = false;
          state.error = action.payload;
        }
      )

      // =====================
      // Delete Invoice
      // =====================

      .addCase(
        deleteInvoice.pending,
        (state) => {
          state.loading = true;
          state.error = null;
        }
      )

      .addCase(
        deleteInvoice.fulfilled,
        (state, action) => {
          state.loading = false;

          state.invoices =
            state.invoices.filter(
              (invoice) =>
                invoice._id !==
                action.payload
            );
        }
      )

      .addCase(
        deleteInvoice.rejected,
        (state, action) => {
          state.loading = false;
          state.error = action.payload;
        }
      )

      // =====================
      // Bulk Delete Invoices
      // =====================

      .addCase(bulkDeleteInvoices.fulfilled, (state, action) => {
        const deletedIds = action.payload?.deletedIds || [];
        if (deletedIds.length > 0) {
          const deletedSet = new Set(deletedIds.map(String));
          state.invoices = state.invoices.filter(
            (invoice) => !deletedSet.has(String(invoice._id))
          );
        }
      });
  },
});

export const {
  clearInvoiceError,
  clearSelectedInvoice,
} = invoiceSlice.actions;

export default invoiceSlice.reducer;
