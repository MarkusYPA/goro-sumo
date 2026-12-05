import { Hono } from "hono";
import { APP_NAME, APP_VERSION, type HealthResponse } from "../shared/constants";
import type { MultiplayerErrorResponse } from "../shared/matchmaker";
import { normalizeRoomCode } from "../shared/protocol";
import { Matchmaker } from "./matchmaker";
import { createProfileRouter } from "./profiles";
import { SumoRoom } from "./room";
import { createStatsRouter } from "./stats";

export { Matchmaker, SumoRoom };

export type WorkerBindings = Omit<
  Env,
  "APP_ENV" | "DB" | "ROOM" | "MATCHMAKER" | "MAX_ONLINE_ROOMS"
> & {
  APP_ENV?: string;
  MAX_ONLINE_ROOMS?: string;
  DB?: D1Database;
  ROOM?: DurableObjectNamespace<SumoRoom>;
  MATCHMAKER?: DurableObjectNamespace<Matchmaker>;
};

export type AppEnv = {
  Bindings: WorkerBindings;
};

export const app = new Hono<AppEnv>();

app.route("/api/profile", createProfileRouter());
app.route("/api", createStatsRouter());

app.post("/api/multiplayer/quick-match", async (c) => {
  const matchmaker = c.env?.MATCHMAKER;
  if (!matchmaker) {
    const err: MultiplayerErrorResponse = {
      ok: false,
      code: "unconfigured",
      error: "Matchmaker is not configured.",
    };
    return c.json(err, 503);
  }

  try {
    const result = await matchmaker.getByName("global").quickMatch();
    if (!result.ok) {
      return c.json(result, 503);
    }
    return c.json(result, 200);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Matchmaker error";
    console.error(JSON.stringify({ event: "quick_match_error", message }));
    const payload: MultiplayerErrorResponse = {
      ok: false,
      code: "error",
      error: "Could not find a match right now.",
    };
    return c.json(payload, 500);
  }
});

app.post("/api/multiplayer/private-room", async (c) => {
  const matchmaker = c.env?.MATCHMAKER;
  if (!matchmaker) {
    const err: MultiplayerErrorResponse = {
      ok: false,
      code: "unconfigured",
      error: "Matchmaker is not configured.",
    };
    return c.json(err, 503);
  }

  try {
    const result = await matchmaker.getByName("global").createPrivateRoom();
    if (!result.ok) {
      return c.json(result, 503);
    }
    return c.json(
      {
        ...result,
        invitePath: `/?room=${result.code}`,
      },
      201,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Matchmaker error";
    console.error(JSON.stringify({ event: "private_room_error", message }));
    const payload: MultiplayerErrorResponse = {
      ok: false,
      code: "error",
      error: "Could not create a private ring right now.",
    };
    return c.json(payload, 500);
  }
});

app.get("/api/multiplayer/status", async (c) => {
  const matchmaker = c.env?.MATCHMAKER;
  if (!matchmaker) {
    const err: MultiplayerErrorResponse = {
      ok: false,
      code: "unconfigured",
      error: "Matchmaker is not configured.",
    };
    return c.json(err, 503);
  }

  try {
    const status = await matchmaker.getByName("global").getStatus();
    return c.json(status, 200);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Matchmaker error";
    console.error(JSON.stringify({ event: "multiplayer_status_error", message }));
    const payload: MultiplayerErrorResponse = {
      ok: false,
      code: "error",
      error: "Could not fetch multiplayer status.",
    };
    return c.json(payload, 500);
  }
});

app.get("/ws/room/:code", async (c) => {
  const code = normalizeRoomCode(c.req.param("code"));
  if (!code) {
    return c.json({ ok: false, error: "Invalid 4-letter room code." }, 400);
  }

  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") {
    return c.text("Expected WebSocket upgrade", 426);
  }

  const roomNamespace = c.env?.ROOM;
  if (!roomNamespace) {
    return c.json({ ok: false, error: "Multiplayer rooms are not configured." }, 503);
  }

  const stub = roomNamespace.getByName(code);
  const targetUrl = new URL(c.req.url);
  targetUrl.searchParams.set("code", code);
  const forwarded = new Request(targetUrl.toString(), c.req.raw);
  return stub.fetch(forwarded);
});

app.get("/api/health", async (c) => {
  const envName = c.env?.APP_ENV ?? "local";
  const db = c.env?.DB;

  if (!db) {
    const payload: HealthResponse = {
      ok: true,
      app: APP_NAME,
      version: APP_VERSION,
      env: envName,
      db: {
        status: "unconfigured",
        schemaVersion: null,
      },
      timestamp: new Date().toISOString(),
    };
    return c.json(payload);
  }

  try {
    const ping = await db.prepare("SELECT 1 AS alive").first<{ alive: number }>();
    if (ping?.alive !== 1) {
      throw new Error("Unexpected D1 ping result");
    }

    let schemaVersion: string | null = null;
    try {
      const meta = await db
        .prepare("SELECT value FROM app_meta WHERE key = ?")
        .bind("schema_version")
        .first<{ value: string }>();
      schemaVersion = meta?.value ?? null;
    } catch {
      // Table may not be migrated yet in a fresh local environment
      schemaVersion = null;
    }

    const payload: HealthResponse = {
      ok: true,
      app: APP_NAME,
      version: APP_VERSION,
      env: envName,
      db: {
        status: "ok",
        schemaVersion,
      },
      timestamp: new Date().toISOString(),
    };
    return c.json(payload);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown D1 error";
    console.error(JSON.stringify({ event: "health_db_error", env: envName, message }));

    const payload: HealthResponse = {
      ok: false,
      app: APP_NAME,
      version: APP_VERSION,
      env: envName,
      db: {
        status: "error",
        schemaVersion: null,
      },
      timestamp: new Date().toISOString(),
    };
    return c.json(payload, 503);
  }
});

export default app;
