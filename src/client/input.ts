import {
  computePullPreview,
  findBody,
  type PullInput,
  type Vec2,
  type WorldState,
} from "../shared/physics";
import { screenToWorld, type AimOverlay, type ArenaTransform } from "./renderer";

export interface ActiveDrag {
  pointerId: number;
  bodyId: string;
  startWorld: Vec2;
  currentWorld: Vec2;
  /** Offset from body center where the pointer originally pressed. */
  anchorOffset: Vec2;
}

export interface PullControllerOptions {
  canvas: HTMLCanvasElement;
  getWorld: () => WorldState;
  getTransform: () => ArenaTransform;
  getControlledBodyId: () => string;
  onPull: (input: PullInput) => void;
}

/**
 * Hit-test helper (generous on touch so edges are easy to grab on phones).
 */
export function isWithinGrabHitArea(
  point: Vec2,
  bodyCenter: Vec2,
  bodyRadius: number,
  pointerType: string,
): boolean {
  const multiplier = pointerType === "touch" ? 1.6 : 1.3;
  const hitRadius = bodyRadius * multiplier;
  const dx = point.x - bodyCenter.x;
  const dy = point.y - bodyCenter.y;
  return dx * dx + dy * dy <= hitRadius * hitRadius;
}

export class DirectPullController {
  private readonly canvas: HTMLCanvasElement;
  private readonly getWorld: () => WorldState;
  private readonly getTransform: () => ArenaTransform;
  private readonly getControlledBodyId: () => string;
  private readonly onPull: (input: PullInput) => void;

  private activeDrag: ActiveDrag | null = null;

  constructor(options: PullControllerOptions) {
    this.canvas = options.canvas;
    this.getWorld = options.getWorld;
    this.getTransform = options.getTransform;
    this.getControlledBodyId = options.getControlledBodyId;
    this.onPull = options.onPull;

    this.canvas.addEventListener("pointerdown", this.handlePointerDown);
    this.canvas.addEventListener("pointermove", this.handlePointerMove);
    this.canvas.addEventListener("pointerup", this.handlePointerUp);
    this.canvas.addEventListener("pointercancel", this.handlePointerCancel);
    this.canvas.addEventListener("lostpointercapture", this.handlePointerCancel);
  }

  public getAimOverlay(): AimOverlay | null {
    if (!this.activeDrag) return null;
    const world = this.getWorld();
    const body = findBody(world, this.activeDrag.bodyId);
    if (!body) return null;

    const pullVector: Vec2 = {
      x: this.activeDrag.currentWorld.x - this.activeDrag.startWorld.x,
      y: this.activeDrag.currentWorld.y - this.activeDrag.startWorld.y,
    };

    const preview = computePullPreview(
      body,
      this.activeDrag.anchorOffset,
      pullVector,
      world.config,
    );

    return {
      bodyId: body.id,
      preview,
    };
  }

  public cancel(): void {
    if (!this.activeDrag) return;
    const { pointerId } = this.activeDrag;
    this.activeDrag = null;
    try {
      if (this.canvas.hasPointerCapture(pointerId)) {
        this.canvas.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore if pointer capture is already released by the browser.
    }
  }

  public destroy(): void {
    this.cancel();
    this.canvas.removeEventListener("pointerdown", this.handlePointerDown);
    this.canvas.removeEventListener("pointermove", this.handlePointerMove);
    this.canvas.removeEventListener("pointerup", this.handlePointerUp);
    this.canvas.removeEventListener("pointercancel", this.handlePointerCancel);
    this.canvas.removeEventListener("lostpointercapture", this.handlePointerCancel);
  }

  private getPointerWorld(e: PointerEvent): Vec2 {
    const rect = this.canvas.getBoundingClientRect();
    return screenToWorld(
      e.clientX - rect.left,
      e.clientY - rect.top,
      this.getTransform(),
    );
  }

  private readonly handlePointerDown = (e: PointerEvent): void => {
    // Reserve right-click (button === 2) for Grab & Release (#11).
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (this.activeDrag) return;

    const world = this.getWorld();
    const bodyId = this.getControlledBodyId();
    const body = findBody(world, bodyId);
    if (!body || body.outOfRing || body.isStatic) return;

    const startWorld = this.getPointerWorld(e);
    if (
      !isWithinGrabHitArea(
        startWorld,
        { x: body.x, y: body.y },
        body.radius,
        e.pointerType,
      )
    ) {
      return;
    }

    this.activeDrag = {
      pointerId: e.pointerId,
      bodyId,
      startWorld,
      currentWorld: startWorld,
      anchorOffset: {
        x: startWorld.x - body.x,
        y: startWorld.y - body.y,
      },
    };

    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic or unsupported pointer capture; drag still works inside canvas.
    }
  };

  private readonly handlePointerMove = (e: PointerEvent): void => {
    if (!this.activeDrag || e.pointerId !== this.activeDrag.pointerId) return;
    this.activeDrag.currentWorld = this.getPointerWorld(e);
  };

  private readonly handlePointerUp = (e: PointerEvent): void => {
    if (!this.activeDrag || e.pointerId !== this.activeDrag.pointerId) return;

    const currentWorld = this.getPointerWorld(e);
    const drag = this.activeDrag;
    this.activeDrag = null;

    try {
      if (this.canvas.hasPointerCapture(e.pointerId)) {
        this.canvas.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore if already released.
    }

    this.onPull({
      bodyId: drag.bodyId,
      anchorOffset: drag.anchorOffset,
      pullVector: {
        x: currentWorld.x - drag.startWorld.x,
        y: currentWorld.y - drag.startWorld.y,
      },
    });
  };

  private readonly handlePointerCancel = (e: PointerEvent): void => {
    if (!this.activeDrag || e.pointerId !== this.activeDrag.pointerId) return;
    this.activeDrag = null;
  };
}
