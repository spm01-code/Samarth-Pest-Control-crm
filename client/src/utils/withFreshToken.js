import { refreshSession, logout, syncAuthFromStorage } from "../slices/authSlice";

let activeRefreshPromise = null;
let authStoreRef = null;

export const attachAuthStore = (store) => {
  authStoreRef = store;
};

const getAuthContext = (thunkAPI = null) => {
  if (thunkAPI && typeof thunkAPI.dispatch === "function" && typeof thunkAPI.getState === "function") {
    return {
      dispatch: thunkAPI.dispatch,
      getState: thunkAPI.getState,
    };
  }
  if (authStoreRef) {
    return {
      dispatch: authStoreRef.dispatch,
      getState: authStoreRef.getState,
    };
  }
  return null;
};

export const getStoredAccessToken = () => {
  if (typeof localStorage !== "undefined") {
    try {
      return localStorage.getItem("accessToken") || null;
    } catch {
      // Ignore storage access failures
    }
  }
  return authStoreRef?.getState?.()?.auth?.token || null;
};

export const getTokenExpiryMs = (token) => {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const base64Url = parts[1];
    const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const jsonPayload = atob(padded);
    const parsed = JSON.parse(jsonPayload);
    if (typeof parsed?.exp === "number") {
      return parsed.exp * 1000;
    }
  } catch {
    return null;
  }
  return null;
};

export const isTokenExpiredOrExpiringSoon = (token, bufferSeconds = 30) => {
  if (!token) return false;
  const expMs = getTokenExpiryMs(token);
  if (!expMs) return false;
  return Date.now() + bufferSeconds * 1000 >= expMs;
};

export const isExpiredTokenError = (error) => {
  if (error?.status === 401) return true;
  const msg = String(error?.message || "").toLowerCase();
  return (
    msg.includes("invalid or expired token") ||
    msg.includes("access token expired") ||
    msg.includes("jwt expired") ||
    msg.includes("unauthorized") ||
    msg.includes("session revoked") ||
    msg.includes("no token provided") ||
    msg.includes("please login")
  );
};

const broadcastTokenRefresh = () => {
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const ch = new BroadcastChannel("spm_auth_channel");
      ch.postMessage({ type: "TOKEN_REFRESHED" });
      ch.close();
    } catch {
      // Ignore BroadcastChannel errors
    }
  }
};

/**
 * Ensures a single in-flight refresh across concurrent requests and synchronizes
 * with any cross-tab token updates already persisted to localStorage.
 */
export const ensureFreshAccessToken = async (thunkAPI = null, failedToken = null) => {
  const ctx = getAuthContext(thunkAPI);
  if (!ctx) {
    throw new Error("Authentication store is not initialized.");
  }

  // If another request/tab already rotated the accessToken, reuse it immediately
  const latestStored = getStoredAccessToken();
  const stateToken = ctx.getState()?.auth?.token || null;
  const candidateToken = latestStored || stateToken;

  if (
    failedToken &&
    candidateToken &&
    candidateToken !== failedToken &&
    !isTokenExpiredOrExpiringSoon(candidateToken, 10)
  ) {
    if (candidateToken !== stateToken) {
      ctx.dispatch(syncAuthFromStorage());
    }
    return candidateToken;
  }

  if (!activeRefreshPromise) {
    activeRefreshPromise = ctx
      .dispatch(refreshSession())
      .unwrap()
      .then((res) => {
        broadcastTokenRefresh();
        return res;
      })
      .finally(() => {
        activeRefreshPromise = null;
      });
  }

  try {
    const refreshedSession = await activeRefreshPromise;
    return refreshedSession.accessToken;
  } catch (refreshErr) {
    const isAuthFailure =
      typeof refreshErr === "object" && refreshErr !== null
        ? Boolean(refreshErr.isAuthFailure)
        : true;

    if (isAuthFailure) {
      ctx.dispatch(logout());
      const expiredErr = new Error(
        refreshErr?.message || "Your session has expired. Please log in again.",
      );
      expiredErr.isAuthFailure = true;
      throw expiredErr;
    }

    const transientErr = new Error(
      "Unable to reach server to refresh your session. Please check your connection and try again.",
    );
    transientErr.isTransient = true;
    throw transientErr;
  }
};

/**
 * Executes an authenticated API call with proactive expiry check, automatic 401
 * refresh, single-flight concurrency protection, and zero infinite retry loops.
 */
export const withFreshToken = async (thunkAPI, request) => {
  const ctx = getAuthContext(thunkAPI);
  let currentToken = ctx?.getState?.()?.auth?.token || getStoredAccessToken();

  // Proactive refresh if the access token is already expired or within 20s of expiry
  if (currentToken && isTokenExpiredOrExpiringSoon(currentToken, 20)) {
    currentToken = await ensureFreshAccessToken(ctx, currentToken);
  }

  try {
    return await request(currentToken);
  } catch (error) {
    if (!isExpiredTokenError(error)) {
      throw error;
    }

    const freshToken = await ensureFreshAccessToken(ctx, currentToken);
    return await request(freshToken);
  }
};

/**
 * Convenience wrapper for React components/pages that do not run inside a Redux thunk.
 */
export const executeWithFreshToken = async (request) => {
  return withFreshToken(null, request);
};

export const subscribeCrossTabAuthSync = () => {
  if (typeof window === "undefined") return () => {};

  const sync = () => {
    authStoreRef?.dispatch?.(syncAuthFromStorage());
  };

  const handleStorage = (e) => {
    if (!e || e.key === "accessToken" || e.key === "admin" || e.key === null) {
      sync();
    }
  };
  window.addEventListener("storage", handleStorage);

  let channel = null;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel("spm_auth_channel");
      channel.onmessage = () => sync();
    } catch {
      channel = null;
    }
  }

  return () => {
    window.removeEventListener("storage", handleStorage);
    if (channel) {
      channel.close();
    }
  };
};

export default withFreshToken;
