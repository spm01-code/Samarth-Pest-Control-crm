import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import { createRenewalAPI, deleteRenewalAPI, bulkDeleteRenewalsAPI, fetchRenewalByIdAPI, fetchRenewalsAPI, updateRenewalAPI } from "../API/renewalAPI";
import withFreshToken from "../utils/withFreshToken";

const call = (api) => async (value, thunkAPI) => {
  try {
    return await withFreshToken(thunkAPI, (token) => api(value, token));
  } catch (error) {
    return thunkAPI.rejectWithValue(error.message);
  }
};

const normalizeSortArg = (arg, fallback = "newest") => {
  const raw = typeof arg === "string" ? arg : arg?.sortOrder;
  if (raw === "oldest" || raw === "newest") return raw;
  return fallback === "oldest" ? "oldest" : "newest";
};

export const createRenewal = createAsyncThunk("renewal/create", call((data, token) => createRenewalAPI(data, token)));
export const fetchRenewals = createAsyncThunk("renewal/list", async (arg, thunkAPI) => {
  try {
    const sortOrder = normalizeSortArg(arg, thunkAPI.getState().renewal?.sortOrder);
    return await withFreshToken(thunkAPI, (token) => fetchRenewalsAPI(token, sortOrder));
  } catch (error) {
    return thunkAPI.rejectWithValue(error.message);
  }
});
export const fetchRenewalById = createAsyncThunk("renewal/get", call((id, token) => fetchRenewalByIdAPI(id, token)));
export const updateRenewal = createAsyncThunk("renewal/update", call(({ id, data }, token) => updateRenewalAPI(id, data, token)));
export const deleteRenewal = createAsyncThunk("renewal/delete", call((id, token) => deleteRenewalAPI(id, token)));
export const bulkDeleteRenewals = createAsyncThunk("renewal/bulkDelete", call((ids, token) => bulkDeleteRenewalsAPI(ids, token)));

const initialState = { renewals: [], renewal: null, sortOrder: "newest", activeListRequestId: null, loading: false, error: null };
const start = (state) => { state.loading = true; state.error = null; };
const fail = (state, action) => { state.loading = false; state.error = action.payload; };

const renewalSlice = createSlice({
  name: "renewal", initialState, reducers: {},
  extraReducers: (builder) => builder
    .addCase(createRenewal.pending, start).addCase(createRenewal.rejected, fail)
    .addCase(createRenewal.fulfilled, (state, action) => {
      state.loading = false;
      if (state.sortOrder === "oldest") {
        state.renewals.push(action.payload.renewal);
      } else {
        state.renewals.unshift(action.payload.renewal);
      }
    })
    .addCase(fetchRenewals.pending, (state, action) => {
      state.loading = true;
      state.error = null;
      state.activeListRequestId = action.meta.requestId;
      state.sortOrder = normalizeSortArg(action.meta.arg, state.sortOrder);
    })
    .addCase(fetchRenewals.rejected, (state, action) => {
      if (state.activeListRequestId && state.activeListRequestId !== action.meta.requestId) return;
      state.loading = false;
      state.error = action.payload;
    })
    .addCase(fetchRenewals.fulfilled, (state, action) => {
      if (state.activeListRequestId && state.activeListRequestId !== action.meta.requestId) return;
      state.loading = false;
      state.renewals = action.payload.renewals;
    })
    .addCase(fetchRenewalById.pending, start).addCase(fetchRenewalById.rejected, fail)
    .addCase(fetchRenewalById.fulfilled, (state, action) => { state.loading = false; state.renewal = action.payload.renewal; })
    .addCase(updateRenewal.pending, start).addCase(updateRenewal.rejected, fail)
    .addCase(updateRenewal.fulfilled, (state, action) => { state.loading = false; state.renewal = action.payload.renewal; state.renewals = state.renewals.map((item) => item._id === action.payload.renewal._id ? action.payload.renewal : item); })
    .addCase(deleteRenewal.pending, start).addCase(deleteRenewal.rejected, fail)
    .addCase(deleteRenewal.fulfilled, (state, action) => { state.loading = false; state.renewals = state.renewals.filter((item) => item._id !== action.meta.arg); })
    .addCase(bulkDeleteRenewals.fulfilled, (state, action) => {
      const deletedSet = new Set((action.payload?.deletedIds || []).map(String));
      if (deletedSet.size > 0) {
        state.renewals = state.renewals.filter((item) => !deletedSet.has(String(item._id)));
      }
    }),
});
export default renewalSlice.reducer;
