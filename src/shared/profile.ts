import { sanitizeCustomization, type WrestlerCustomization } from "./customization";

export const USERNAME_MIN_LENGTH = 2;
export const USERNAME_MAX_LENGTH = 16;
export const PIN_LENGTH = 4;

const USERNAME_PATTERN = /^[A-Za-z0-9 _-]+$/;
const PIN_PATTERN = /^\d{4}$/;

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
  hasPin: boolean;
  customization: WrestlerCustomization;
  stats: ProfileStats;
  createdAt: string;
}

export interface RegisterProfileRequest {
  username: string;
  pin?: string;
  customization?: Partial<WrestlerCustomization>;
}

export interface LoginProfileRequest {
  username: string;
  pin: string;
}

export interface UpdatePinRequest {
  pin: string;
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
    | "invalid_pin"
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

export type PinValidationResult =
  | { ok: true; pin: string }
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
 * Validate a 4-digit numeric PIN used for cross-device sign-in.
 */
export function validatePin(raw: unknown): PinValidationResult {
  if (typeof raw !== "string") {
    return { ok: false, error: "PIN must be a 4-digit number." };
  }

  const trimmed = raw.trim();
  if (!PIN_PATTERN.test(trimmed)) {
    return { ok: false, error: "PIN must be exactly 4 digits (0–9)." };
  }

  return { ok: true, pin: trimmed };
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
