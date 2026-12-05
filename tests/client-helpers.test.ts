import { describe, expect, it } from "vitest";
import { ARENA_SIZE, WRESTLER_RADIUS } from "../src/shared/constants";
import { isWithinGrabHitArea } from "../src/client/input";
import {
  computeArenaTransform,
  screenToWorld,
  worldToScreen,
} from "../src/client/renderer";

describe("Client arena transform and input helpers", () => {
  it("maps arena center (0, 0) to canvas center and round-trips coordinates cleanly", () => {
    const transform = computeArenaTransform(480, 480, 2);
    expect(transform.scale).toBeCloseTo(480 / ARENA_SIZE, 6);
    expect(transform.centerX).toBe(240);
    expect(transform.centerY).toBe(240);

    const centerScreen = worldToScreen(0, 0, transform);
    expect(centerScreen).toEqual({ x: 240, y: 240 });

    const sampleWorld = { x: -92, y: 145 };
    const screen = worldToScreen(sampleWorld.x, sampleWorld.y, transform);
    const back = screenToWorld(screen.x, screen.y, transform);
    expect(back.x).toBeCloseTo(sampleWorld.x, 6);
    expect(back.y).toBeCloseTo(sampleWorld.y, 6);
  });

  it("clamps devicePixelRatio safely between 1 and 2", () => {
    expect(computeArenaTransform(300, 300, 0.5).dpr).toBe(1);
    expect(computeArenaTransform(300, 300, 3).dpr).toBe(2);
  });

  it("provides a more generous grab hit area for touch than mouse", () => {
    const center = { x: 0, y: 0 };
    // Just outside mouse hit radius (1.3 * R) but inside touch hit radius (1.6 * R).
    const rimEdgePoint = { x: WRESTLER_RADIUS * 1.45, y: 0 };

    expect(
      isWithinGrabHitArea(rimEdgePoint, center, WRESTLER_RADIUS, "mouse"),
    ).toBe(false);
    expect(
      isWithinGrabHitArea(rimEdgePoint, center, WRESTLER_RADIUS, "touch"),
    ).toBe(true);
    // Well outside both
    expect(
      isWithinGrabHitArea(
        { x: WRESTLER_RADIUS * 2, y: 0 },
        center,
        WRESTLER_RADIUS,
        "touch",
      ),
    ).toBe(false);
  });
});
