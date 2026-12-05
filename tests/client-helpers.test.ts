import { describe, expect, it, vi } from "vitest";
import { ARENA_SIZE, WRESTLER_RADIUS } from "../src/shared/constants";
import { createBody, createWorld, type PullInput } from "../src/shared/physics";
import { DirectPullController, isWithinGrabHitArea } from "../src/client/input";
import {
  computeArenaTransform,
  screenToWorld,
  worldToScreen,
} from "../src/client/renderer";

type Listener = (event: unknown) => void;

function createMockEventTarget() {
  const listeners = new Map<string, Set<Listener>>();
  return {
    addEventListener(type: string, fn: Listener) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: Listener) {
      listeners.get(type)?.delete(fn);
    },
    emit(type: string, event: Record<string, unknown>) {
      const fullEvent = {
        preventDefault: vi.fn(),
        ...event,
      };
      for (const fn of listeners.get(type) ?? []) {
        fn(fullEvent);
      }
    },
  };
}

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
    // Just outside normal mouse hit radius (1.3 * R) but inside touch hit radius (1.6 * R).
    const rimEdgePoint = { x: WRESTLER_RADIUS * 1.45, y: 0 };

    expect(
      isWithinGrabHitArea(rimEdgePoint, center, WRESTLER_RADIUS, "mouse", false),
    ).toBe(false);
    expect(
      isWithinGrabHitArea(rimEdgePoint, center, WRESTLER_RADIUS, "mouse", true),
    ).toBe(true);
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

  it("supports chorded mouse left-drag dashing while holding right-click grab", () => {
    const mockWindow = createMockEventTarget();
    const prevWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      value: mockWindow,
      configurable: true,
      writable: true,
    });

    try {
      const mockCanvas = {
        ...createMockEventTarget(),
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 600 }),
        setPointerCapture: vi.fn(),
        releasePointerCapture: vi.fn(),
        hasPointerCapture: vi.fn(() => true),
      };

      const world = createWorld([
        createBody({ id: "player", x: 0, y: 0 }),
        createBody({ id: "dummy", kind: "dummy", x: 75, y: 0 }),
      ]);
      const transform = computeArenaTransform(600, 600, 1);

      const pulls: PullInput[] = [];
      const onGrabStart = vi.fn();
      const onGrabRelease = vi.fn();

      const controller = new DirectPullController({
        canvas: mockCanvas as unknown as HTMLCanvasElement,
        getWorld: () => world,
        getTransform: () => transform,
        getControlledBodyId: () => "player",
        onPull: (input) => pulls.push(input),
        onGrabStart,
        onGrabRelease,
      });

      // 1. Right-click down anywhere on canvas starts grab (buttons = 2).
      mockCanvas.emit("pointerdown", {
        pointerId: 1,
        pointerType: "mouse",
        button: 2,
        buttons: 2,
        clientX: 300,
        clientY: 300,
      });
      expect(onGrabStart).toHaveBeenCalledTimes(1);
      expect(onGrabRelease).toHaveBeenCalledTimes(0);

      // 2. While holding right-click, left-click down on wrestler edge fires pointermove (buttons = 3).
      mockCanvas.emit("pointermove", {
        pointerId: 1,
        pointerType: "mouse",
        button: 0,
        buttons: 3,
        clientX: 330, // world x = +30 (right edge of wrestler at 0,0)
        clientY: 300,
      });
      expect(controller.getAimOverlay()).not.toBeNull();

      // 3. Drag downward while still holding both buttons (buttons = 3).
      mockCanvas.emit("pointermove", {
        pointerId: 1,
        pointerType: "mouse",
        button: -1,
        buttons: 3,
        clientX: 330,
        clientY: 410, // pullVector = (0, +110)
      });
      const overlay = controller.getAimOverlay();
      expect(overlay?.preview.applied).toBe(true);
      expect(overlay?.preview.deltaAngularVelocity).toBeGreaterThan(0);

      // 4. Release left-click while still holding right-click fires pointermove (buttons = 2).
      mockCanvas.emit("pointermove", {
        pointerId: 1,
        pointerType: "mouse",
        button: 0,
        buttons: 2,
        clientX: 330,
        clientY: 410,
      });
      expect(pulls).toHaveLength(1);
      expect(pulls[0].anchorOffset.x).toBeCloseTo(30, 4);
      expect(pulls[0].pullVector.y).toBeCloseTo(110, 4);
      expect(onGrabRelease).toHaveBeenCalledTimes(0);

      // 5. Release right-click fires pointerup (buttons = 0) and releases grab.
      mockCanvas.emit("pointerup", {
        pointerId: 1,
        pointerType: "mouse",
        button: 2,
        buttons: 0,
        clientX: 330,
        clientY: 410,
      });
      expect(onGrabRelease).toHaveBeenCalledTimes(1);

      controller.destroy();
    } finally {
      Object.defineProperty(globalThis, "window", {
        value: prevWindow,
        configurable: true,
        writable: true,
      });
    }
  });
});
