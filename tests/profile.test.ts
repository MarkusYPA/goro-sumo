import { describe, expect, it } from "vitest";
import {
  validatePin,
  validateUsername,
  type ProfileAuthResponse,
  type ProfileErrorResponse,
  type ProfileMeResponse,
} from "../src/shared/profile";
import { app, type WorkerBindings } from "../src/worker/index";
import type { ProfileDbRow } from "../src/worker/profiles";

/**
 * Lightweight in-memory mock of Cloudflare D1 supporting the profile SQL statements.
 */
function createInMemoryProfileDb(): D1Database {
  const rows = new Map<string, ProfileDbRow>();

  function executeStatement(sql: string, params: unknown[]) {
    const normalized = sql.replace(/\s+/g, " ").trim();

    return {
      first: async <T>(): Promise<T | null> => {
        if (normalized.startsWith("SELECT id FROM profiles WHERE username_lower = ?")) {
          const target = String(params[0]);
          for (const row of rows.values()) {
            if (row.username_lower === target) return { id: row.id } as T;
          }
          return null;
        }

        if (normalized.includes("WHERE p.username_lower = ?")) {
          const target = String(params[0]);
          for (const row of rows.values()) {
            if (row.username_lower === target) return { ...row } as T;
          }
          return null;
        }

        if (normalized.includes("WHERE p.session_token_hash = ?")) {
          const hash = String(params[0]);
          for (const row of rows.values()) {
            if (row.session_token_hash === hash) return { ...row } as T;
          }
          return null;
        }

        return null;
      },
      run: async () => {
        if (normalized.startsWith("INSERT INTO profiles")) {
          const [id, username, usernameLower, tokenHash, pinHash, customizationJson, createdAt] =
            params as [string, string, string, string, string | null, string, string, string];
          for (const existing of rows.values()) {
            if (existing.username_lower === usernameLower) {
              throw new Error("UNIQUE constraint failed: profiles.username_lower");
            }
          }
          rows.set(id, {
            id,
            username,
            username_lower: usernameLower,
            session_token_hash: tokenHash,
            pin_hash: pinHash,
            customization_json: customizationJson,
            created_at: createdAt,
            cpu_wins: 0,
            cpu_losses: 0,
            cpu_ring_outs: 0,
            online_wins: 0,
            online_losses: 0,
            online_ring_outs: 0,
            current_streak: 0,
            best_streak: 0,
          });
          return { success: true };
        }

        if (normalized.startsWith("INSERT INTO profile_stats")) {
          return { success: true };
        }

        if (normalized.startsWith("UPDATE profiles SET session_token_hash = ?")) {
          const [tokenHash, , id] = params as [string, string, string];
          const row = rows.get(id);
          if (row) {
            row.session_token_hash = tokenHash;
          }
          return { success: true };
        }

        if (normalized.startsWith("UPDATE profiles SET pin_hash = ?")) {
          const [pinHash, , id] = params as [string, string, string];
          const row = rows.get(id);
          if (row) {
            row.pin_hash = pinHash;
          }
          return { success: true };
        }

        return { success: true };
      },
    };
  }

  return {
    prepare(sql: string) {
      let bound: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          bound = args;
          return stmt;
        },
        first<T>() {
          return executeStatement(sql, bound).first<T>();
        },
        run() {
          return executeStatement(sql, bound).run();
        },
      };
      return stmt as unknown as D1PreparedStatement;
    },
    async batch(statements: D1PreparedStatement[]) {
      const results = [];
      for (const s of statements) {
        results.push(await s.run());
      }
      return results;
    },
  } as unknown as D1Database;
}

describe("profile validation helpers", () => {
  it("normalizes and validates usernames", () => {
    expect(validateUsername("  Mochi   King  ")).toEqual({
      ok: true,
      username: "Mochi King",
      usernameLower: "mochi king",
    });
    expect(validateUsername("a").ok).toBe(false);
    expect(validateUsername("WayTooLongWrestlerName").ok).toBe(false);
    expect(validateUsername("bad@name!").ok).toBe(false);
  });

  it("validates 4-digit numeric PINs", () => {
    expect(validatePin("0429")).toEqual({ ok: true, pin: "0429" });
    expect(validatePin("123").ok).toBe(false);
    expect(validatePin("12345").ok).toBe(false);
    expect(validatePin("12ab").ok).toBe(false);
  });
});

describe("Worker /api/profile endpoints", () => {
  it("registers a username without email, rejects duplicates case-insensitively, and hydrates /me", async () => {
    const db = createInMemoryProfileDb();
    const env = { APP_ENV: "preview", DB: db } as WorkerBindings;

    const regRes = await app.request(
      "/api/profile/register",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "Yokozuna_1" }),
      },
      env,
    );
    expect(regRes.status).toBe(201);

    const regBody = (await regRes.json()) as ProfileAuthResponse;
    expect(regBody.ok).toBe(true);
    expect(regBody.token).toMatch(/^[0-9a-f]{64}$/);
    expect(regBody.profile.username).toBe("Yokozuna_1");
    expect(regBody.profile.hasPin).toBe(false);

    // Duplicate username with different casing -> 409 Conflict
    const dupRes = await app.request(
      "/api/profile/register",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "yokozuna_1" }),
      },
      env,
    );
    expect(dupRes.status).toBe(409);
    const dupBody = (await dupRes.json()) as ProfileErrorResponse;
    expect(dupBody.code).toBe("username_taken");

    // Hydrate profile via Bearer token
    const meRes = await app.request(
      "/api/profile/me",
      { headers: { Authorization: `Bearer ${regBody.token}` } },
      env,
    );
    expect(meRes.status).toBe(200);
    const meBody = (await meRes.json()) as ProfileMeResponse;
    expect(meBody.profile.id).toBe(regBody.profile.id);
    expect(meBody.profile.stats.cpuWins).toBe(0);

    // Missing or invalid token -> 401
    const unauthRes = await app.request("/api/profile/me", {}, env);
    expect(unauthRes.status).toBe(401);
  });

  it("supports adding a 4-digit PIN and signing in on another device", async () => {
    const db = createInMemoryProfileDb();
    const env = { APP_ENV: "preview", DB: db } as WorkerBindings;

    const regRes = await app.request(
      "/api/profile/register",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "ChankoChef" }),
      },
      env,
    );
    const regBody = (await regRes.json()) as ProfileAuthResponse;

    // Login fails before a PIN is set
    const earlyLogin = await app.request(
      "/api/profile/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "ChankoChef", pin: "2468" }),
      },
      env,
    );
    expect(earlyLogin.status).toBe(401);

    // Set 4-digit PIN using authenticated session
    const pinRes = await app.request(
      "/api/profile/pin",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${regBody.token}`,
        },
        body: JSON.stringify({ pin: "2468" }),
      },
      env,
    );
    expect(pinRes.status).toBe(200);
    const pinBody = (await pinRes.json()) as ProfileMeResponse;
    expect(pinBody.profile.hasPin).toBe(true);

    // Wrong PIN fails
    const badPinRes = await app.request(
      "/api/profile/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "chankochef", pin: "9999" }),
      },
      env,
    );
    expect(badPinRes.status).toBe(401);

    // Correct PIN signs in and issues a fresh session token
    const loginRes = await app.request(
      "/api/profile/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "chankochef", pin: "2468" }),
      },
      env,
    );
    expect(loginRes.status).toBe(200);
    const loginBody = (await loginRes.json()) as ProfileAuthResponse;
    expect(loginBody.profile.username).toBe("ChankoChef");
    expect(loginBody.token).not.toBe(regBody.token);

    // New token works on /me
    const newMeRes = await app.request(
      "/api/profile/me",
      { headers: { Authorization: `Bearer ${loginBody.token}` } },
      env,
    );
    expect(newMeRes.status).toBe(200);
  });

  it("returns 503 when D1 binding is unconfigured", async () => {
    const res = await app.request(
      "/api/profile/register",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "SumoTest" }),
      },
      {} as WorkerBindings,
    );
    expect(res.status).toBe(503);
  });
});
