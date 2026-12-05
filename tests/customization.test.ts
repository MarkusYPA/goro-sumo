import { describe, expect, it } from "vitest";
import { createSeededRng } from "../src/shared/bot";
import {
  DEFAULT_CUSTOMIZATION,
  randomizeCustomization,
  resolveWrestlerVisuals,
  sanitizeCustomization,
} from "../src/shared/customization";
import type { ProfileAuthResponse, ProfileMeResponse } from "../src/shared/profile";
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
