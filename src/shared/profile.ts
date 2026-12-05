import { sanitizeCustomization, type WrestlerCustomization } from "./customization";

export const USERNAME_MIN_LENGTH = 2;
export const USERNAME_MAX_LENGTH = 16;
export const PASSWORD_MIN_LENGTH = 4;
export const PASSWORD_MAX_LENGTH = 32;

const USERNAME_PATTERN = /^[A-Za-z0-9 _-]+$/;

export interface ProfileStats {
  cpuWins: number;
  cpuLosses: number;
  cpuRingOuts: number;
  onlineWins: number;
  onlineLosses: number;
  onlineRingOuts: number;
  currentStreak: number;
  bestStreak: number;
}

export const EMPTY_PROFILE_STATS: Readonly<ProfileStats> = Object.freeze({
  cpuWins: 0,
  cpuLosses: 0,
  cpuRingOuts: 0,
  onlineWins: 0,
  onlineLosses: 0,
  onlineRingOuts: 0,
  currentStreak: 0,
  bestStreak: 0,
});

export interface UserProfile {
  id: string;
  username: string;
  hasPassword: boolean;
  customization: WrestlerCustomization;
  stats: ProfileStats;
  createdAt: string;
}

export interface RegisterProfileRequest {
  username: string;
  password: string;
  customization?: Partial<WrestlerCustomization>;
}

export interface LoginProfileRequest {
  username: string;
  password: string;
}

export interface UpdatePasswordRequest {
  password: string;
}

export interface ProfileAuthResponse {
  ok: true;
  token: string;
  profile: UserProfile;
}

export interface ProfileMeResponse {
  ok: true;
  profile: UserProfile;
}

export interface ProfileErrorResponse {
  ok: false;
  error: string;
  code:
    | "invalid_username"
    | "invalid_password"
    | "username_taken"
    | "invalid_credentials"
    | "unauthorized"
    | "db_unconfigured"
    | "db_error"
    | "invalid_body";
}

export type UsernameValidationResult =
  | { ok: true; username: string; usernameLower: string }
  | { ok: false; error: string };

export type PasswordValidationResult =
  | { ok: true; password: string }
  | { ok: false; error: string };

/**
 * Normalize and validate a wrestler username (2–16 chars, letters/numbers/spaces/_/-).
 */
export function validateUsername(raw: unknown): UsernameValidationResult {
  if (typeof raw !== "string") {
    return { ok: false, error: "Username is required." };
  }

  const normalized = raw.trim().replace(/\s+/g, " ");
  if (normalized.length < USERNAME_MIN_LENGTH) {
    return {
      ok: false,
      error: `Username must be at least ${USERNAME_MIN_LENGTH} characters.`,
    };
  }
  if (normalized.length > USERNAME_MAX_LENGTH) {
    return {
      ok: false,
      error: `Username must be at most ${USERNAME_MAX_LENGTH} characters.`,
    };
  }
  if (!USERNAME_PATTERN.test(normalized)) {
    return {
      ok: false,
      error: "Use only letters, numbers, spaces, hyphens, or underscores.",
    };
  }

  return {
    ok: true,
    username: normalized,
    usernameLower: normalized.toLowerCase(),
  };
}

/**
 * Validate a wrestler password (4–32 characters, no special character requirements).
 */
export function validatePassword(raw: unknown): PasswordValidationResult {
  if (typeof raw !== "string") {
    return { ok: false, error: "Password is required." };
  }

  if (raw.trim().length === 0) {
    return { ok: false, error: "Password cannot be blank." };
  }

  if (raw.length < PASSWORD_MIN_LENGTH) {
    return {
      ok: false,
      error: `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`,
    };
  }

  if (raw.length > PASSWORD_MAX_LENGTH) {
    return {
      ok: false,
      error: `Password must be at most ${PASSWORD_MAX_LENGTH} characters.`,
    };
  }

  return { ok: true, password: raw };
}

/**
 * Safely parse a JSON customization string from D1 into a validated WrestlerCustomization.
 */
export function parseCustomizationJson(raw: string | null | undefined): WrestlerCustomization {
  if (!raw) return sanitizeCustomization(null);
  try {
    return sanitizeCustomization(JSON.parse(raw));
  } catch {
    return sanitizeCustomization(null);
  }
}
