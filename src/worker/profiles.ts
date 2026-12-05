import { Hono } from "hono";
import { sanitizeCustomization } from "../shared/customization";
import {
  EMPTY_PROFILE_STATS,
  parseCustomizationJson,
  validatePassword,
  validateUsername,
  type ProfileAuthResponse,
  type ProfileErrorResponse,
  type ProfileMeResponse,
  type UserProfile,
} from "../shared/profile";
import type { AppEnv } from "./index";

const PBKDF2_ITERATIONS = 50_000;
const PASSWORD_HASH_PREFIX = "pbkdf2";

export interface ProfileDbRow {
  id: string;
  username: string;
  username_lower: string;
  session_token_hash: string;
  pin_hash: string | null;
  customization_json: string;
  created_at: string;
  cpu_wins: number | null;
  cpu_losses: number | null;
  cpu_ring_outs: number | null;
  online_wins: number | null;
  online_losses: number | null;
  online_ring_outs: number | null;
  current_streak: number | null;
  best_streak: number | null;
}

const PROFILE_SELECT_SQL = `
  SELECT
    p.id,
    p.username,
    p.username_lower,
    p.session_token_hash,
    p.pin_hash,
    p.customization_json,
    p.created_at,
    s.cpu_wins,
    s.cpu_losses,
    s.cpu_ring_outs,
    s.online_wins,
    s.online_losses,
    s.online_ring_outs,
    s.current_streak,
    s.best_streak
  FROM profiles p
  LEFT JOIN profile_stats s ON s.profile_id = p.id
`;

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const buffer = new ArrayBuffer(hex.length / 2);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function generateSessionToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export async function hashSessionToken(token: string): Promise<string> {
  const encoded = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return bytesToHex(new Uint8Array(digest));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(new ArrayBuffer(16));
  crypto.getRandomValues(salt);
  const derived = await derivePasswordKey(password, salt);
  return `${PASSWORD_HASH_PREFIX}$${bytesToHex(salt)}$${bytesToHex(derived)}`;
}

export async function verifyPassword(
  password: string,
  storedHash: string,
): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== PASSWORD_HASH_PREFIX) return false;
  const salt = hexToBytes(parts[1]);
  const expected = hexToBytes(parts[2]);
  if (!salt || !expected) return false;
  const derived = await derivePasswordKey(password, salt);
  return constantTimeEqual(derived, expected);
}

async function derivePasswordKey(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    256,
  );
  return new Uint8Array(bits);
}

export function mapRowToProfile(row: ProfileDbRow): UserProfile {
  return {
    id: row.id,
    username: row.username,
    hasPassword: Boolean(row.pin_hash),
    customization: parseCustomizationJson(row.customization_json),
    stats: {
      cpuWins: row.cpu_wins ?? EMPTY_PROFILE_STATS.cpuWins,
      cpuLosses: row.cpu_losses ?? EMPTY_PROFILE_STATS.cpuLosses,
      cpuRingOuts: row.cpu_ring_outs ?? EMPTY_PROFILE_STATS.cpuRingOuts,
      onlineWins: row.online_wins ?? EMPTY_PROFILE_STATS.onlineWins,
      onlineLosses: row.online_losses ?? EMPTY_PROFILE_STATS.onlineLosses,
      onlineRingOuts: row.online_ring_outs ?? EMPTY_PROFILE_STATS.onlineRingOuts,
      currentStreak: row.current_streak ?? EMPTY_PROFILE_STATS.currentStreak,
      bestStreak: row.best_streak ?? EMPTY_PROFILE_STATS.bestStreak,
    },
    createdAt: row.created_at,
  };
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const match = /^Bearer\s+([0-9a-f]{32,128})$/i.exec(authHeader.trim());
  return match ? match[1] : null;
}

/**
 * Look up the authenticated profile row from an `Authorization: Bearer <token>` header.
 */
export async function authenticateRequest(
  db: D1Database,
  authHeader: string | undefined,
): Promise<ProfileDbRow | null> {
  const token = extractBearerToken(authHeader);
  if (!token) return null;
  const tokenHash = await hashSessionToken(token);
  const row = await db
    .prepare(`${PROFILE_SELECT_SQL} WHERE p.session_token_hash = ?`)
    .bind(tokenHash)
    .first<ProfileDbRow>();
  return row ?? null;
}

function errorJson(
  code: ProfileErrorResponse["code"],
  error: string,
): ProfileErrorResponse {
  return { ok: false, code, error };
}

export function createProfileRouter(): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.post("/register", async (c) => {
    const db = c.env?.DB;
    if (!db) {
      return c.json(errorJson("db_unconfigured", "Database is not configured."), 503);
    }

    let body: { username?: unknown; password?: unknown; customization?: unknown };
    try {
      body = (await c.req.json()) as {
        username?: unknown;
        password?: unknown;
        customization?: unknown;
      };
    } catch {
      return c.json(errorJson("invalid_body", "Request body must be valid JSON."), 400);
    }

    const usernameCheck = validateUsername(body.username);
    if (!usernameCheck.ok) {
      return c.json(errorJson("invalid_username", usernameCheck.error), 400);
    }

    const passwordCheck = validatePassword(body.password);
    if (!passwordCheck.ok) {
      return c.json(errorJson("invalid_password", passwordCheck.error), 400);
    }

    const passwordHash = await hashPassword(passwordCheck.password);

    try {
      const existing = await db
        .prepare("SELECT id FROM profiles WHERE username_lower = ?")
        .bind(usernameCheck.usernameLower)
        .first<{ id: string }>();

      if (existing) {
        return c.json(
          errorJson(
            "username_taken",
            "That username is already claimed. Pick another or sign in.",
          ),
          409,
        );
      }

      const id = crypto.randomUUID();
      const token = generateSessionToken();
      const tokenHash = await hashSessionToken(token);
      const nowIso = new Date().toISOString();
      const customization = sanitizeCustomization(body.customization);
      const customizationJson = JSON.stringify(customization);

      await db.batch([
        db
          .prepare(
            `INSERT INTO profiles
              (id, username, username_lower, session_token_hash, pin_hash, customization_json, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            usernameCheck.username,
            usernameCheck.usernameLower,
            tokenHash,
            passwordHash,
            customizationJson,
            nowIso,
            nowIso,
          ),
        db
          .prepare("INSERT INTO profile_stats (profile_id, updated_at) VALUES (?, ?)")
          .bind(id, nowIso),
      ]);

      const profile: UserProfile = {
        id,
        username: usernameCheck.username,
        hasPassword: true,
        customization,
        stats: { ...EMPTY_PROFILE_STATS },
        createdAt: nowIso,
      };

      const payload: ProfileAuthResponse = {
        ok: true,
        token,
        profile,
      };
      return c.json(payload, 201);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Database error";
      if (message.toLowerCase().includes("unique")) {
        return c.json(
          errorJson("username_taken", "That username is already claimed."),
          409,
        );
      }
      console.error(JSON.stringify({ event: "profile_register_error", message }));
      return c.json(errorJson("db_error", "Could not create profile right now."), 500);
    }
  });

  router.post("/login", async (c) => {
    const db = c.env?.DB;
    if (!db) {
      return c.json(errorJson("db_unconfigured", "Database is not configured."), 503);
    }

    let body: { username?: unknown; password?: unknown };
    try {
      body = (await c.req.json()) as { username?: unknown; password?: unknown };
    } catch {
      return c.json(errorJson("invalid_body", "Request body must be valid JSON."), 400);
    }

    const usernameCheck = validateUsername(body.username);
    if (!usernameCheck.ok) {
      return c.json(errorJson("invalid_username", usernameCheck.error), 400);
    }

    const passwordCheck = validatePassword(body.password);
    if (!passwordCheck.ok) {
      return c.json(errorJson("invalid_password", passwordCheck.error), 400);
    }

    try {
      const row = await db
        .prepare(`${PROFILE_SELECT_SQL} WHERE p.username_lower = ?`)
        .bind(usernameCheck.usernameLower)
        .first<ProfileDbRow>();

      if (!row || !row.pin_hash) {
        return c.json(
          errorJson("invalid_credentials", "Invalid username or password."),
          401,
        );
      }

      const valid = await verifyPassword(passwordCheck.password, row.pin_hash);
      if (!valid) {
        return c.json(
          errorJson("invalid_credentials", "Invalid username or password."),
          401,
        );
      }

      const token = generateSessionToken();
      const tokenHash = await hashSessionToken(token);
      const nowIso = new Date().toISOString();

      await db
        .prepare(
          "UPDATE profiles SET session_token_hash = ?, updated_at = ? WHERE id = ?",
        )
        .bind(tokenHash, nowIso, row.id)
        .run();

      const payload: ProfileAuthResponse = {
        ok: true,
        token,
        profile: mapRowToProfile(row),
      };
      return c.json(payload, 200);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Database error";
      console.error(JSON.stringify({ event: "profile_login_error", message }));
      return c.json(errorJson("db_error", "Could not sign in right now."), 500);
    }
  });

  router.get("/me", async (c) => {
    const db = c.env?.DB;
    if (!db) {
      return c.json(errorJson("db_unconfigured", "Database is not configured."), 503);
    }

    try {
      const row = await authenticateRequest(db, c.req.header("Authorization"));
      if (!row) {
        return c.json(
          errorJson("unauthorized", "Session expired or invalid."),
          401,
        );
      }

      const payload: ProfileMeResponse = {
        ok: true,
        profile: mapRowToProfile(row),
      };
      return c.json(payload, 200);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Database error";
      console.error(JSON.stringify({ event: "profile_me_error", message }));
      return c.json(errorJson("db_error", "Could not load profile right now."), 500);
    }
  });

  router.post("/password", async (c) => {
    const db = c.env?.DB;
    if (!db) {
      return c.json(errorJson("db_unconfigured", "Database is not configured."), 503);
    }

    let body: { password?: unknown };
    try {
      body = (await c.req.json()) as { password?: unknown };
    } catch {
      return c.json(errorJson("invalid_body", "Request body must be valid JSON."), 400);
    }

    const passwordCheck = validatePassword(body.password);
    if (!passwordCheck.ok) {
      return c.json(errorJson("invalid_password", passwordCheck.error), 400);
    }

    try {
      const row = await authenticateRequest(db, c.req.header("Authorization"));
      if (!row) {
        return c.json(
          errorJson("unauthorized", "Sign in to set or update your password."),
          401,
        );
      }

      const passwordHash = await hashPassword(passwordCheck.password);
      const nowIso = new Date().toISOString();

      await db
        .prepare("UPDATE profiles SET pin_hash = ?, updated_at = ? WHERE id = ?")
        .bind(passwordHash, nowIso, row.id)
        .run();

      const updated: ProfileDbRow = { ...row, pin_hash: passwordHash };
      const payload: ProfileMeResponse = {
        ok: true,
        profile: mapRowToProfile(updated),
      };
      return c.json(payload, 200);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Database error";
      console.error(JSON.stringify({ event: "profile_password_error", message }));
      return c.json(errorJson("db_error", "Could not update password right now."), 500);
    }
  });

  router.put("/customization", async (c) => {
    const db = c.env?.DB;
    if (!db) {
      return c.json(errorJson("db_unconfigured", "Database is not configured."), 503);
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(errorJson("invalid_body", "Request body must be valid JSON."), 400);
    }

    if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
      return c.json(
        errorJson("invalid_body", "Customization payload must be a JSON object."),
        400,
      );
    }

    try {
      const row = await authenticateRequest(db, c.req.header("Authorization"));
      if (!row) {
        return c.json(
          errorJson("unauthorized", "Sign in to save customization to your profile."),
          401,
        );
      }

      const sanitized = sanitizeCustomization(rawBody);
      const customizationJson = JSON.stringify(sanitized);
      const nowIso = new Date().toISOString();

      await db
        .prepare("UPDATE profiles SET customization_json = ?, updated_at = ? WHERE id = ?")
        .bind(customizationJson, nowIso, row.id)
        .run();

      const updated: ProfileDbRow = { ...row, customization_json: customizationJson };
      const payload: ProfileMeResponse = {
        ok: true,
        profile: mapRowToProfile(updated),
      };
      return c.json(payload, 200);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Database error";
      console.error(JSON.stringify({ event: "profile_customization_error", message }));
      return c.json(
        errorJson("db_error", "Could not save customization right now."),
        500,
      );
    }
  });

  return router;
}
