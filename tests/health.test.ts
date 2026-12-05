import { describe, expect, it } from "vitest";
import { APP_NAME, RING_RADIUS, WRESTLER_RADIUS, type HealthResponse } from "../src/shared/constants";
import { app } from "../src/worker/index";

describe("GET /api/health", () => {
  it("returns ok status and app metadata", async () => {
    const response = await app.request("/api/health");
    expect(response.status).toBe(200);

    const body = (await response.json()) as HealthResponse;
    expect(body.ok).toBe(true);
    expect(body.app).toBe(APP_NAME);
    expect(typeof body.version).toBe("string");
    expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false);
  });
});

describe("shared arena constants", () => {
  it("keeps wrestler smaller than the ring radius", () => {
    expect(WRESTLER_RADIUS).toBeGreaterThan(0);
    expect(RING_RADIUS).toBeGreaterThan(WRESTLER_RADIUS * 3);
  });
});
