import jwt from "jsonwebtoken";
import crypto from "crypto";

const DEFAULT_ACCESS_EXPIRY = "15m";
const DEFAULT_REFRESH_EXPIRY = "30d";
const DEFAULT_REFRESH_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Converts a JWT duration string (e.g. "15m", "12h", "30d", "7d", or seconds number)
 * into milliseconds so JWT expiry, cookie maxAge, and DB sessionExpiresAt stay aligned.
 */
export const parseDurationToMs = (value, fallbackMs = DEFAULT_REFRESH_MS) => {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value * 1000;
  }
  if (typeof value !== "string") return fallbackMs;
  const trimmed = value.trim();
  if (!trimmed) return fallbackMs;

  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed) * 1000;
  }

  const match = trimmed.match(/^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d|w)$/i);
  if (!match) return fallbackMs;

  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const multipliers = {
    ms: 1,
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
    w: 7 * 24 * 60 * 60 * 1000,
  };
  const ms = Math.round(amount * (multipliers[unit] || 0));
  return Number.isFinite(ms) && ms > 0 ? ms : fallbackMs;
};

export const getAccessTokenExpiry = () =>
  String(process.env.ACCESS_TOKEN_EXPIRY || DEFAULT_ACCESS_EXPIRY).trim();

export const getRefreshTokenExpiry = () =>
  String(process.env.REFRESH_TOKEN_EXPIRY || DEFAULT_REFRESH_EXPIRY).trim();

export const getRefreshTokenMaxAgeMs = () => {
  const configuredRefreshMs = parseDurationToMs(
    getRefreshTokenExpiry(),
    DEFAULT_REFRESH_MS,
  );
  const maxHoursRaw = process.env.MAX_SESSION_HOURS;
  if (maxHoursRaw !== undefined && maxHoursRaw !== "") {
    const maxHours = Number(maxHoursRaw);
    if (Number.isFinite(maxHours) && maxHours > 0) {
      const maxSessionMs = Math.round(maxHours * 60 * 60 * 1000);
      // Respect MAX_SESSION_HOURS only if REFRESH_TOKEN_EXPIRY wasn't explicitly set higher,
      // or take the configured refresh expiry when MAX_SESSION_HOURS matches/exceeds it.
      if (process.env.REFRESH_TOKEN_EXPIRY) {
        return Math.max(configuredRefreshMs, maxSessionMs);
      }
      return maxSessionMs;
    }
  }
  return configuredRefreshMs;
};

export const hashToken = (token) => {
  if (!token) return null;
  return crypto.createHash("sha256").update(String(token)).digest("hex");
};

export const generateAccessToken = (userOrId) => {
  if (!process.env.ACCESS_TOKEN_SECRET) {
    throw new Error("ACCESS_TOKEN_SECRET must be set in server/.env");
  }

  const isObject = typeof userOrId === "object" && userOrId !== null;
  const adminId = isObject ? (userOrId._id || userOrId.id) : userOrId;
  const role = isObject ? (userOrId.role || "employee") : "admin";
  const email = isObject ? userOrId.email : undefined;
  const tokenVersion = isObject ? (userOrId.tokenVersion || 0) : 0;

  const payload = {
    adminId,
    id: adminId,
    role,
    email,
    tokenVersion,
  };

  const expiresIn = getAccessTokenExpiry();

  return jwt.sign(payload, process.env.ACCESS_TOKEN_SECRET, {
    expiresIn,
  });
};

export const generateRefreshToken = (userOrId, options = {}) => {
  if (!process.env.REFRESH_TOKEN_SECRET) {
    throw new Error("REFRESH_TOKEN_SECRET must be set in server/.env");
  }

  const isObject = typeof userOrId === "object" && userOrId !== null;
  const adminId = isObject ? (userOrId._id || userOrId.id) : userOrId;
  const role = isObject ? (userOrId.role || "employee") : "admin";
  const tokenVersion = isObject ? (userOrId.tokenVersion || 0) : 0;
  const sessionId = options.sessionId || crypto.randomUUID();
  const jti = crypto.randomUUID();

  const payload = {
    adminId,
    id: adminId,
    role,
    tokenVersion,
    sessionId,
    jti,
  };

  const expiresIn = getRefreshTokenExpiry();

  return jwt.sign(payload, process.env.REFRESH_TOKEN_SECRET, {
    expiresIn,
  });
};
