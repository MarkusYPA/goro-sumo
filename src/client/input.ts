import {
  computePullPreview,
  findBody,
  getActiveGrab,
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
  grabButton?: HTMLButtonElement | null;
  getWorld: () => WorldState;
  getTransform: () => ArenaTransform;
  getControlledBodyId: () => string;
  onPull: (input: PullInput) => void;
  onGrabStart?: () => void;
  onGrabRelease?: () => void;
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
  private readonly grabButton: HTMLButtonElement | null;
  private readonly getWorld: () => WorldState;
  private readonly getTransform: () => ArenaTransform;
  private readonly getControlledBodyId: () => string;
  private readonly onPull: (input: PullInput) => void;
  private readonly onGrabStart?: () => void;
  private readonly onGrabRelease?: () => void;

  private activeDrag: ActiveDrag | null = null;
  private activeGrabSources = new Set<string>();
  private grabButtonPointerId: number | null = null;

  constructor(options: PullControllerOptions) {
    this.canvas = options.canvas;
    this.grabButton = options.grabButton ?? null;
    this.getWorld = options.getWorld;
    this.getTransform = options.getTransform;
    this.getControlledBodyId = options.getControlledBodyId;
    this.onPull = options.onPull;
    this.onGrabStart = options.onGrabStart;
    this.onGrabRelease = options.onGrabRelease;

    this.canvas.addEventListener("pointerdown", this.handleCanvasPointerDown);
    this.canvas.addEventListener("pointermove", this.handleCanvasPointerMove);
    this.canvas.addEventListener("pointerup", this.handleCanvasPointerUp);
    this.canvas.addEventListener("pointercancel", this.handleCanvasPointerCancel);
    this.canvas.addEventListener("lostpointercapture", this.handleCanvasPointerCancel);

    if (this.grabButton) {
      this.grabButton.addEventListener("pointerdown", this.handleGrabButtonDown);
      this.grabButton.addEventListener("pointerup", this.handleGrabButtonUp);
      this.grabButton.addEventListener("pointercancel", this.handleGrabButtonUp);
      this.grabButton.addEventListener("lostpointercapture", this.handleGrabButtonUp);
    }

    window.addEventListener("pointerup", this.handleWindowMouseRightUp);
    window.addEventListener("keydown", this.handleKeyDown);
    window.addEventListener("keyup", this.handleKeyUp);
    window.addEventListener("blur", this.handleWindowBlur);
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
      Boolean(getActiveGrab(world, body.id)),
    );

    return {
      bodyId: body.id,
      preview,
    };
  }

  public cancel(): void {
    if (this.activeDrag) {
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

    if (this.grabButton && this.grabButtonPointerId !== null) {
      try {
        if (this.grabButton.hasPointerCapture(this.grabButtonPointerId)) {
          this.grabButton.releasePointerCapture(this.grabButtonPointerId);
        }
      } catch {
        // Ignore if already released.
      }
      this.grabButtonPointerId = null;
    }

    if (this.activeGrabSources.size > 0) {
      this.activeGrabSources.clear();
      this.onGrabRelease?.();
    }
  }

  public destroy(): void {
    this.cancel();
    this.canvas.removeEventListener("pointerdown", this.handleCanvasPointerDown);
    this.canvas.removeEventListener("pointermove", this.handleCanvasPointerMove);
    this.canvas.removeEventListener("pointerup", this.handleCanvasPointerUp);
    this.canvas.removeEventListener("pointercancel", this.handleCanvasPointerCancel);
    this.canvas.removeEventListener("lostpointercapture", this.handleCanvasPointerCancel);

    if (this.grabButton) {
      this.grabButton.removeEventListener("pointerdown", this.handleGrabButtonDown);
      this.grabButton.removeEventListener("pointerup", this.handleGrabButtonUp);
      this.grabButton.removeEventListener("pointercancel", this.handleGrabButtonUp);
      this.grabButton.removeEventListener("lostpointercapture", this.handleGrabButtonUp);
    }

    window.removeEventListener("pointerup", this.handleWindowMouseRightUp);
    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("keyup", this.handleKeyUp);
    window.removeEventListener("blur", this.handleWindowBlur);
  }

  private addGrabSource(source: string): void {
    const wasEmpty = this.activeGrabSources.size === 0;
    this.activeGrabSources.add(source);
    if (wasEmpty) {
      this.onGrabStart?.();
    }
  }

  private removeGrabSource(source: string): void {
    if (!this.activeGrabSources.delete(source)) return;
    if (this.activeGrabSources.size === 0) {
      this.onGrabRelease?.();
    }
  }

  private getPointerWorld(e: PointerEvent): Vec2 {
    const rect = this.canvas.getBoundingClientRect();
    return screenToWorld(
      e.clientX - rect.left,
      e.clientY - rect.top,
      this.getTransform(),
    );
  }

  private readonly handleCanvasPointerDown = (e: PointerEvent): void => {
    // Desktop right-click triggers Grab & Release (independent of left-drag).
    if (e.pointerType === "mouse" && e.button === 2) {
      e.preventDefault();
      this.addGrabSource("mouse-right");
      return;
    }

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

  private readonly handleCanvasPointerMove = (e: PointerEvent): void => {
    if (!this.activeDrag || e.pointerId !== this.activeDrag.pointerId) return;
    this.activeDrag.currentWorld = this.getPointerWorld(e);
  };

  private readonly handleCanvasPointerUp = (e: PointerEvent): void => {
    if (e.pointerType === "mouse" && e.button === 2) {
      this.removeGrabSource("mouse-right");
      return;
    }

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

  private readonly handleCanvasPointerCancel = (e: PointerEvent): void => {
    if (this.activeDrag && e.pointerId === this.activeDrag.pointerId) {
      this.activeDrag = null;
    }
  };

  private readonly handleWindowMouseRightUp = (e: PointerEvent): void => {
    if (e.pointerType === "mouse" && e.button === 2) {
      this.removeGrabSource("mouse-right");
    }
  };

  private readonly handleGrabButtonDown = (e: PointerEvent): void => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    this.grabButtonPointerId = e.pointerId;
    try {
      this.grabButton?.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if unsupported.
    }
    this.addGrabSource("grab-button");
  };

  private readonly handleGrabButtonUp = (e: PointerEvent): void => {
    if (
      this.grabButtonPointerId !== null &&
      e.pointerId !== this.grabButtonPointerId
    ) {
      return;
    }
    this.grabButtonPointerId = null;
    try {
      if (this.grabButton?.hasPointerCapture(e.pointerId)) {
        this.grabButton.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore if already released.
    }
    this.removeGrabSource("grab-button");
  };

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat) return;
    if (e.code === "Space" || e.key === "g" || e.key === "G") {
      e.preventDefault();
      this.addGrabSource(`key-${e.code}`);
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    if (e.code === "Space" || e.key === "g" || e.key === "G") {
      this.removeGrabSource(`key-${e.code}`);
    }
  };

  private readonly handleWindowBlur = (): void => {
    this.cancel();
  };
}
