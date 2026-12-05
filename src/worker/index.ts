import { Hono } from "hono";
import { APP_NAME, APP_VERSION, type HealthResponse } from "../shared/constants";
import { createProfileRouter } from "./profiles";
import { createStatsRouter } from "./stats";

export type WorkerBindings = Omit<Env, "APP_ENV" | "DB"> & {
  APP_ENV?: string;
  DB?: D1Database;
};

export type AppEnv = {
  Bindings: WorkerBindings;
};

export const app = new Hono<AppEnv>();

app.route("/api/profile", createProfileRouter());
app.route("/api", createStatsRouter());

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
