import { createSlice, createAsyncThunk } from "@reduxjs/toolkit";
import {
  registerUser,
  verifyOTP,
  loginUser,
  loginSecretAdminAPI,
  refreshAccessToken,
  logoutUserAPI,
} from "../API/authAPI";

// REGISTER (NORMAL / EMPLOYEE)
export const register = createAsyncThunk(
  "auth/register",
  async (data, thunkAPI) => {
    try {
      return await registerUser(data);
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  }
);

// VERIFY OTP
export const verifyOtp = createAsyncThunk(
  "auth/verifyOtp",
  async (data, thunkAPI) => {
    try {
      return await verifyOTP(data);
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  }
);

// LOGIN (NORMAL / EMPLOYEE)
export const login = createAsyncThunk(
  "auth/login",
  async (data, thunkAPI) => {
    try {
      return await loginUser(data);
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  }
);

// SECRET ADMIN LOGIN
export const loginSecretAdmin = createAsyncThunk(
  "auth/loginSecretAdmin",
  async ({ secretPath, data }, thunkAPI) => {
    try {
      return await loginSecretAdminAPI(secretPath, data);
    } catch (error) {
      return thunkAPI.rejectWithValue(error.message);
    }
  }
);

// REFRESH SESSION
export const refreshSession = createAsyncThunk(
  "auth/refreshSession",
  async (_, thunkAPI) => {
    try {
      return await refreshAccessToken();
    } catch (error) {
      return thunkAPI.rejectWithValue({
        message: error.message || "Session refresh failed",
        status: error.status || null,
        isAuthFailure: Boolean(error.isAuthFailure),
      });
    }
  }
);

// LOGOUT THUNK
export const performLogout = createAsyncThunk(
  "auth/performLogout",
  async (_, { dispatch }) => {
    try {
      await logoutUserAPI();
    } catch {
      // Ignore network errors on logout
    } finally {
      dispatch(authSlice.actions.logout());
      if (typeof BroadcastChannel !== "undefined") {
        try {
          const ch = new BroadcastChannel("spm_auth_channel");
          ch.postMessage({ type: "LOGOUT" });
          ch.close();
        } catch {
          // Ignore BroadcastChannel errors
        }
      }
    }
  }
);

const readStoredUser = () => {
  try {
    return JSON.parse(localStorage.getItem("admin")) || null;
  } catch {
    return null;
  }
};

const authSlice = createSlice({
  name: "auth",

  initialState: {
    user: readStoredUser(),
    token: localStorage.getItem("accessToken") || null,
    loading: false,
    error: null,
    success: false,
  },

  reducers: {
    logout: (state) => {
      state.user = null;
      state.token = null;
      state.success = false;

      localStorage.removeItem("accessToken");
      localStorage.removeItem("admin");
    },

    syncAuthFromStorage: (state) => {
      state.token = localStorage.getItem("accessToken") || null;
      state.user = readStoredUser();
    },

    clearError: (state) => {
      state.error = null;
    },
  },

  extraReducers: (builder) => {
    builder
      // REGISTER
      .addCase(register.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(register.fulfilled, (state) => {
        state.loading = false;
        state.success = true;
      })
      .addCase(register.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
      })

      // VERIFY OTP
      .addCase(verifyOtp.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(verifyOtp.fulfilled, (state) => {
        state.loading = false;
        state.success = true;
      })
      .addCase(verifyOtp.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
      })

      // NORMAL LOGIN
      .addCase(login.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(login.fulfilled, (state, action) => {
        state.loading = false;
        state.success = true;

        state.user = action.payload.admin;
        state.token = action.payload.accessToken;

        localStorage.setItem("accessToken", action.payload.accessToken);
        localStorage.setItem("admin", JSON.stringify(action.payload.admin));
      })
      .addCase(login.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
      })

      // SECRET ADMIN LOGIN
      .addCase(loginSecretAdmin.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(loginSecretAdmin.fulfilled, (state, action) => {
        state.loading = false;
        state.success = true;

        state.user = action.payload.admin;
        state.token = action.payload.accessToken;

        localStorage.setItem("accessToken", action.payload.accessToken);
        localStorage.setItem("admin", JSON.stringify(action.payload.admin));
      })
      .addCase(loginSecretAdmin.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
      })

      // REFRESH SESSION
      .addCase(refreshSession.fulfilled, (state, action) => {
        state.user = action.payload.admin;
        state.token = action.payload.accessToken;
        state.error = null;

        localStorage.setItem("accessToken", action.payload.accessToken);
        localStorage.setItem("admin", JSON.stringify(action.payload.admin));
      })
      .addCase(refreshSession.rejected, (state, action) => {
        const isAuthFailure =
          typeof action.payload === "object" && action.payload !== null
            ? Boolean(action.payload.isAuthFailure)
            : true;
        state.error =
          typeof action.payload === "object" && action.payload !== null
            ? action.payload.message
            : action.payload;

        // Only clear local session if refresh genuinely failed due to auth/revocation,
        // never on temporary network or 5xx outages.
        if (isAuthFailure) {
          state.user = null;
          state.token = null;
          localStorage.removeItem("accessToken");
          localStorage.removeItem("admin");
        }
      });
  },
});

export const { logout, syncAuthFromStorage, clearError } = authSlice.actions;

export default authSlice.reducer;
