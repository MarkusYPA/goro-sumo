import { describe, expect, it } from "vitest";
import { APP_NAME, RING_RADIUS, WRESTLER_RADIUS, type HealthResponse } from "../src/shared/constants";
import { app, type WorkerBindings } from "../src/worker/index";

function createMockDb(options: {
  pingResult?: { alive: number } | null;
  pingError?: Error;
  schemaVersion?: string | null;
  metaError?: Error;
}): D1Database {
  return {
    prepare(sql: string) {
      const stmt = {
        bind() {
          return stmt;
        },
        async first<T>() {
          if (sql.includes("SELECT 1")) {
            if (options.pingError) throw options.pingError;
            return (options.pingResult ?? { alive: 1 }) as T;
          }
          if (sql.includes("app_meta")) {
            if (options.metaError) throw options.metaError;
            return (options.schemaVersion ? { value: options.schemaVersion } : null) as T;
          }
          return null as T;
        },
      };
      return stmt as unknown as D1PreparedStatement;
    },
  } as unknown as D1Database;
}

describe("GET /api/health", () => {
  it("reports unconfigured when DB binding is absent", async () => {
    const response = await app.request("/api/health", {}, {} as WorkerBindings);
    expect(response.status).toBe(200);

    const body = (await response.json()) as HealthResponse;
    expect(body.ok).toBe(true);
    expect(body.app).toBe(APP_NAME);
    expect(body.env).toBe("local");
    expect(body.db).toEqual({ status: "unconfigured", schemaVersion: null });
    expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false);
  });

  it("reports ok and schemaVersion when D1 is reachable and migrated", async () => {
    const mockDb = createMockDb({ schemaVersion: "1" });
    const response = await app.request(
      "/api/health",
      {},
      { APP_ENV: "preview", DB: mockDb } as WorkerBindings,
    );
    expect(response.status).toBe(200);

    const body = (await response.json()) as HealthResponse;
    expect(body.ok).toBe(true);
    expect(body.env).toBe("preview");
    expect(body.db).toEqual({ status: "ok", schemaVersion: "1" });
  });

  it("reports ok with null schemaVersion when app_meta is not migrated yet", async () => {
    const mockDb = createMockDb({ metaError: new Error("no such table: app_meta") });
    const response = await app.request(
      "/api/health",
      {},
      { APP_ENV: "local", DB: mockDb } as WorkerBindings,
    );
    expect(response.status).toBe(200);

    const body = (await response.json()) as HealthResponse;
    expect(body.ok).toBe(true);
    expect(body.db).toEqual({ status: "ok", schemaVersion: null });
  });

  it("returns 503 when D1 ping fails", async () => {
    const mockDb = createMockDb({ pingError: new Error("D1 unavailable") });
    const response = await app.request(
      "/api/health",
      {},
      { APP_ENV: "production", DB: mockDb } as WorkerBindings,
    );
    expect(response.status).toBe(503);

    const body = (await response.json()) as HealthResponse;
    expect(body.ok).toBe(false);
    expect(body.env).toBe("production");
    expect(body.db).toEqual({ status: "error", schemaVersion: null });
  });
});

describe("shared arena constants", () => {
  it("keeps wrestler smaller than the ring radius", () => {
    expect(WRESTLER_RADIUS).toBeGreaterThan(0);
    expect(RING_RADIUS).toBeGreaterThan(WRESTLER_RADIUS * 3);
  });
});
