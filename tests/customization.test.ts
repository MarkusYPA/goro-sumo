import { describe, expect, it } from "vitest";
import { createSeededRng } from "../src/shared/bot";
import {
  DEFAULT_CUSTOMIZATION,
  randomizeCustomization,
  resolveWrestlerVisuals,
  sanitizeCustomization,
} from "../src/shared/customization";
import {
  validateUsername,
  type ProfileAuthResponse,
  type ProfileMeResponse,
} from "../src/shared/profile";
import {
  SHIKONA_DIRECT_SUFFIXES,
  SHIKONA_NO_SUFFIXES,
  generateShikona,
} from "../src/shared/shikona";
import {
  CUSTOMIZATION_STORAGE_KEY,
  GUEST_NAME_STORAGE_KEY,
  loadGuestName,
  loadLocalCustomization,
} from "../src/client/customize";
import { app, type WorkerBindings } from "../src/worker/index";
import type { ProfileDbRow } from "../src/worker/profiles";

function createCustomizationMockDb(): D1Database {
  const rows = new Map<string, ProfileDbRow>();

  function runStmt(sql: string, params: unknown[]) {
    const normalized = sql.replace(/\s+/g, " ").trim();
    return {
      first: async <T>(): Promise<T | null> => {
        if (normalized.startsWith("SELECT id FROM profiles WHERE username_lower = ?")) {
          for (const row of rows.values()) {
            if (row.username_lower === String(params[0])) return { id: row.id } as T;
          }
          return null;
        }
        if (normalized.includes("WHERE p.session_token_hash = ?")) {
          for (const row of rows.values()) {
            if (row.session_token_hash === String(params[0])) return { ...row } as T;
          }
          return null;
        }
        return null;
      },
      run: async () => {
        if (normalized.startsWith("INSERT INTO profiles")) {
          const [id, username, usernameLower, tokenHash, pinHash, customizationJson, createdAt] =
            params as [string, string, string, string, string | null, string, string, string];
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
        } else if (normalized.startsWith("UPDATE profiles SET customization_json = ?")) {
          const [customizationJson, , id] = params as [string, string, string];
          const row = rows.get(id);
          if (row) row.customization_json = customizationJson;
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
          return runStmt(sql, bound).first<T>();
        },
        run() {
          return runStmt(sql, bound).run();
        },
      };
      return stmt as unknown as D1PreparedStatement;
    },
    async batch(statements: D1PreparedStatement[]) {
      const results = [];
      for (const s of statements) results.push(await s.run());
      return results;
    },
  } as unknown as D1Database;
}

describe("wrestler customization catalog and sanitization", () => {
  it("falls back cleanly to defaults for missing or unknown fields", () => {
    expect(sanitizeCustomization(null)).toEqual(DEFAULT_CUSTOMIZATION);
    expect(
      sanitizeCustomization({
        mawashiId: "neon-invalid",
        bodyTintId: "bronze",
        topknotId: "oicho",
        hairColorId: "purple-invalid",
        eyeColorId: "blue",
      }),
    ).toEqual({
      mawashiId: "crimson",
      bodyTintId: "bronze",
      topknotId: "oicho",
      hairColorId: "black",
      eyeColorId: "blue",
    });
  });

  it("resolves natural hair/eye colors and supports deterministic randomization", () => {
    const custom = randomizeCustomization(createSeededRng(42));
    expect(sanitizeCustomization(custom)).toEqual(custom);

    const visuals = resolveWrestlerVisuals({
      mawashiId: "obsidian",
      bodyTintId: "tan",
      topknotId: "oicho",
      hairColorId: "ginger",
      eyeColorId: "green",
    });
    expect(visuals.mawashiColor).toBe("#1e293b");
    expect(visuals.mawashiTrimColor).toBe("#fbbf24");
    expect(visuals.topknotStyle).toBe("oicho");
    expect(visuals.hairColor).toBe("#9c4d28");
    expect(visuals.eyeColor).toBe("#2f784c");
  });
});

describe("sumo shikona generator and randomized guest defaults", () => {
  it("generates valid, varied sumo shikona with direct and 'no' patterns", () => {
    const rng = createSeededRng(2026);
    const seen = new Set<string>();
    let hasNoPattern = false;
    let hasDirectPattern = false;

    const allSuffixes = new Set([...SHIKONA_DIRECT_SUFFIXES, ...SHIKONA_NO_SUFFIXES]);

    for (let i = 0; i < 80; i++) {
      const name = generateShikona(rng);
      const check = validateUsername(name);
      expect(check.ok).toBe(true);
      seen.add(name);

      if (name.includes("no")) {
        hasNoPattern = true;
      } else {
        hasDirectPattern = true;
      }

      const endsWithKnownSuffix = [...allSuffixes].some((s) =>
        name.toLowerCase().endsWith(s),
      );
      expect(endsWithKnownSuffix).toBe(true);
    }

    expect(hasNoPattern).toBe(true);
    expect(hasDirectPattern).toBe(true);
    expect(seen.size).toBeGreaterThan(45);

    // Deterministic with identical seed
    expect(generateShikona(createSeededRng(99))).toBe(generateShikona(createSeededRng(99)));

    // Respects avoid option when re-rolling
    const first = generateShikona(createSeededRng(7));
    const rerolled = generateShikona(createSeededRng(7), { avoid: first });
    expect(rerolled.toLowerCase()).not.toBe(first.toLowerCase());
  });

  it("randomizes and persists guest look and shikona on first visit, then restores saved values", () => {
    const store = new Map<string, string>();
    const prevWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      value: {
        localStorage: {
          getItem: (key: string) => store.get(key) ?? null,
          setItem: (key: string, val: string) => store.set(key, val),
          removeItem: (key: string) => store.delete(key),
        },
      },
      configurable: true,
      writable: true,
    });

    try {
      // Two independent first-time guests with different RNG seeds get distinct names & looks
      const look1 = loadLocalCustomization(createSeededRng(101));
      const name1 = loadGuestName(createSeededRng(101));
      expect(store.has(CUSTOMIZATION_STORAGE_KEY)).toBe(true);
      expect(store.has(GUEST_NAME_STORAGE_KEY)).toBe(true);

      // Reloading restores the persisted values rather than re-randomizing
      expect(loadLocalCustomization(createSeededRng(999))).toEqual(look1);
      expect(loadGuestName(createSeededRng(999))).toBe(name1);

      // Fresh second guest storage gets a different randomized look & shikona
      store.clear();
      const look2 = loadLocalCustomization(createSeededRng(202));
      const name2 = loadGuestName(createSeededRng(202));
      expect(name2).not.toBe(name1);
      expect(look2).not.toEqual(look1);
    } finally {
      Object.defineProperty(globalThis, "window", {
        value: prevWindow,
        configurable: true,
        writable: true,
      });
    }
  });
});

describe("Worker PUT /api/profile/customization", () => {
  it("carries over guest customization on register and persists updates via PUT", async () => {
    const db = createCustomizationMockDb();
    const env = { APP_ENV: "preview", DB: db } as WorkerBindings;

    const regRes = await app.request(
      "/api/profile/register",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "RikishiArt",
          password: "artpassword",
          customization: {
            mawashiId: "emerald",
            topknotId: "oicho",
            hairColorId: "blonde",
          },
        }),
      },
      env,
    );
    expect(regRes.status).toBe(201);
    const regBody = (await regRes.json()) as ProfileAuthResponse;
    expect(regBody.profile.customization.mawashiId).toBe("emerald");
    expect(regBody.profile.customization.topknotId).toBe("oicho");

    // Unauthenticated PUT -> 401
    const unauthRes = await app.request(
      "/api/profile/customization",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mawashiId: "gold" }),
      },
      env,
    );
    expect(unauthRes.status).toBe(401);

    // Invalid payload (array instead of object) -> 400
    const badRes = await app.request(
      "/api/profile/customization",
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${regBody.token}`,
        },
        body: JSON.stringify(["nope"]),
      },
      env,
    );
    expect(badRes.status).toBe(400);

    // Authenticated PUT updates D1 and round-trips through /me
    const putRes = await app.request(
      "/api/profile/customization",
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${regBody.token}`,
        },
        body: JSON.stringify({
          mawashiId: "sakura",
          bodyTintId: "deep",
          topknotId: "wild",
          hairColorId: "gray",
          eyeColorId: "blue",
        }),
      },
      env,
    );
    expect(putRes.status).toBe(200);
    const putBody = (await putRes.json()) as ProfileMeResponse;
    expect(putBody.profile.customization).toEqual({
      mawashiId: "sakura",
      bodyTintId: "deep",
      topknotId: "wild",
      hairColorId: "gray",
      eyeColorId: "blue",
    });

    const meRes = await app.request(
      "/api/profile/me",
      { headers: { Authorization: `Bearer ${regBody.token}` } },
      env,
    );
    const meBody = (await meRes.json()) as ProfileMeResponse;
    expect(meBody.profile.customization).toEqual(putBody.profile.customization);
  });
});
