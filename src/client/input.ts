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
  pointerType: string;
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
  isInputEnabled?: () => boolean;
  onPull: (input: PullInput) => void;
  onGrabStart?: () => void;
  onGrabRelease?: () => void;
}

/**
 * Hit-test helper (generous on touch and while holding a grab so edges are easy to pull).
 */
export function isWithinGrabHitArea(
  point: Vec2,
  bodyCenter: Vec2,
  bodyRadius: number,
  pointerType: string,
  isGrabbing: boolean = false,
): boolean {
  const multiplier =
    pointerType === "touch" ? 1.6 : isGrabbing ? 1.45 : 1.3;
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
  private readonly isInputEnabled?: () => boolean;
  private readonly onPull: (input: PullInput) => void;
  private readonly onGrabStart?: () => void;
  private readonly onGrabRelease?: () => void;

  private activeDrag: ActiveDrag | null = null;
  private activeGrabSources = new Set<string>();
  private grabButtonPointerId: number | null = null;
  private capturedCanvasPointerId: number | null = null;
  private mouseLeftDown = false;
  private mouseRightDown = false;

  constructor(options: PullControllerOptions) {
    this.canvas = options.canvas;
    this.grabButton = options.grabButton ?? null;
    this.getWorld = options.getWorld;
    this.getTransform = options.getTransform;
    this.getControlledBodyId = options.getControlledBodyId;
    this.isInputEnabled = options.isInputEnabled;
    this.onPull = options.onPull;
    this.onGrabStart = options.onGrabStart;
    this.onGrabRelease = options.onGrabRelease;

    this.canvas.addEventListener("pointerdown", this.handleCanvasPointerDown);
    this.canvas.addEventListener("pointermove", this.handleCanvasPointerMove);
    this.canvas.addEventListener("pointerup", this.handleCanvasPointerUp);
    this.canvas.addEventListener("pointercancel", this.handleCanvasPointerCancel);
    this.canvas.addEventListener("lostpointercapture", this.handleCanvasLostCapture);

    if (this.grabButton) {
      this.grabButton.addEventListener("pointerdown", this.handleGrabButtonDown);
      this.grabButton.addEventListener("pointerup", this.handleGrabButtonUp);
      this.grabButton.addEventListener("pointercancel", this.handleGrabButtonUp);
      this.grabButton.addEventListener("lostpointercapture", this.handleGrabButtonUp);
    }

    window.addEventListener("pointerup", this.handleWindowMouseUp);
    window.addEventListener("keydown", this.handleKeyDown);
    window.addEventListener("keyup", this.handleKeyUp);
    window.addEventListener("blur", this.handleWindowBlur);
  }

  public getAimOverlay(): AimOverlay | null {
    if (!this.activeDrag || !this.isEnabled()) return null;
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
    this.activeDrag = null;
    this.mouseLeftDown = false;
    this.mouseRightDown = false;

    if (this.capturedCanvasPointerId !== null) {
      const pid = this.capturedCanvasPointerId;
      this.capturedCanvasPointerId = null;
      try {
        if (this.canvas.hasPointerCapture(pid)) {
          this.canvas.releasePointerCapture(pid);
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
    this.canvas.removeEventListener("lostpointercapture", this.handleCanvasLostCapture);

    if (this.grabButton) {
      this.grabButton.removeEventListener("pointerdown", this.handleGrabButtonDown);
      this.grabButton.removeEventListener("pointerup", this.handleGrabButtonUp);
      this.grabButton.removeEventListener("pointercancel", this.handleGrabButtonUp);
      this.grabButton.removeEventListener("lostpointercapture", this.handleGrabButtonUp);
    }

    window.removeEventListener("pointerup", this.handleWindowMouseUp);
    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("keyup", this.handleKeyUp);
    window.removeEventListener("blur", this.handleWindowBlur);
  }

  private isEnabled(): boolean {
    return this.isInputEnabled ? this.isInputEnabled() : true;
  }

  private addGrabSource(source: string): void {
    if (!this.isEnabled()) return;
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

  private captureCanvasPointer(pointerId: number): void {
    if (this.capturedCanvasPointerId === pointerId) return;
    try {
      this.canvas.setPointerCapture(pointerId);
      this.capturedCanvasPointerId = pointerId;
    } catch {
      // Synthetic or unsupported pointer capture; drag still works inside canvas.
    }
  }

  private releaseCanvasPointer(pointerId: number): void {
    if (this.capturedCanvasPointerId !== pointerId) return;
    this.capturedCanvasPointerId = null;
    try {
      if (this.canvas.hasPointerCapture(pointerId)) {
        this.canvas.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore if already released.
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

  private tryStartDrag(e: PointerEvent): void {
    if (this.activeDrag || !this.isEnabled()) return;

    const world = this.getWorld();
    const bodyId = this.getControlledBodyId();
    const body = findBody(world, bodyId);
    if (!body || body.outOfRing || body.isStatic) return;

    const startWorld = this.getPointerWorld(e);
    const isGrabbing = Boolean(getActiveGrab(world, bodyId));
    if (
      !isWithinGrabHitArea(
        startWorld,
        { x: body.x, y: body.y },
        body.radius,
        e.pointerType,
        isGrabbing,
      )
    ) {
      return;
    }

    this.activeDrag = {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      bodyId,
      startWorld,
      currentWorld: startWorld,
      anchorOffset: {
        x: startWorld.x - body.x,
        y: startWorld.y - body.y,
      },
    };
  }

  private finishDrag(e: PointerEvent): void {
    if (!this.activeDrag) return;
    if (
      this.activeDrag.pointerType !== "mouse" &&
      e.pointerId !== this.activeDrag.pointerId
    ) {
      return;
    }

    const currentWorld = this.getPointerWorld(e);
    const drag = this.activeDrag;
    this.activeDrag = null;

    this.onPull({
      bodyId: drag.bodyId,
      anchorOffset: drag.anchorOffset,
      pullVector: {
        x: currentWorld.x - drag.startWorld.x,
        y: currentWorld.y - drag.startWorld.y,
      },
    });
  }

  /**
   * Synchronize mouse button transitions across W3C chorded pointer events:
   * pressing/releasing a second mouse button fires `pointermove` (not `pointerdown`/`pointerup`),
   * so we inspect the `e.buttons` bitmask on every mouse pointer event.
   */
  private syncMouseChord(e: PointerEvent): void {
    const leftNow = (e.buttons & 1) !== 0;
    const rightNow = (e.buttons & 2) !== 0;

    if (rightNow && !this.mouseRightDown) {
      this.mouseRightDown = true;
      this.addGrabSource("mouse-right");
    } else if (!rightNow && this.mouseRightDown) {
      this.mouseRightDown = false;
      this.removeGrabSource("mouse-right");
    }

    if (leftNow && !this.mouseLeftDown) {
      this.mouseLeftDown = true;
      this.tryStartDrag(e);
    } else if (!leftNow && this.mouseLeftDown) {
      this.mouseLeftDown = false;
      this.finishDrag(e);
    } else if (leftNow && this.activeDrag && this.activeDrag.pointerType === "mouse") {
      this.activeDrag.currentWorld = this.getPointerWorld(e);
    }

    if (leftNow || rightNow) {
      this.captureCanvasPointer(e.pointerId);
    } else {
      this.releaseCanvasPointer(e.pointerId);
    }
  }

  private readonly handleCanvasPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === "mouse") {
      if (e.button === 2) {
        e.preventDefault();
      }
      this.syncMouseChord(e);
      return;
    }

    // Touch / pen: each finger has a unique pointerId.
    this.tryStartDrag(e);
    if (this.activeDrag && this.activeDrag.pointerId === e.pointerId) {
      this.captureCanvasPointer(e.pointerId);
    }
  };

  private readonly handleCanvasPointerMove = (e: PointerEvent): void => {
    if (e.pointerType === "mouse") {
      if (this.mouseLeftDown || this.mouseRightDown || (e.buttons & 3) !== 0) {
        this.syncMouseChord(e);
      }
      return;
    }

    if (!this.activeDrag || e.pointerId !== this.activeDrag.pointerId) return;
    this.activeDrag.currentWorld = this.getPointerWorld(e);
  };

  private readonly handleCanvasPointerUp = (e: PointerEvent): void => {
    if (e.pointerType === "mouse") {
      this.syncMouseChord(e);
      return;
    }

    if (!this.activeDrag || e.pointerId !== this.activeDrag.pointerId) return;
    this.finishDrag(e);
    this.releaseCanvasPointer(e.pointerId);
  };

  private readonly handleCanvasPointerCancel = (e: PointerEvent): void => {
    if (e.pointerType === "mouse") {
      this.mouseLeftDown = false;
      this.mouseRightDown = false;
      this.activeDrag = null;
      this.removeGrabSource("mouse-right");
      this.releaseCanvasPointer(e.pointerId);
      return;
    }

    if (this.activeDrag && e.pointerId === this.activeDrag.pointerId) {
      this.activeDrag = null;
      this.releaseCanvasPointer(e.pointerId);
    }
  };

  private readonly handleCanvasLostCapture = (e: PointerEvent): void => {
    if (this.capturedCanvasPointerId === e.pointerId) {
      this.capturedCanvasPointerId = null;
    }
    if (e.pointerType !== "mouse" && this.activeDrag?.pointerId === e.pointerId) {
      this.activeDrag = null;
    }
  };

  private readonly handleWindowMouseUp = (e: PointerEvent): void => {
    if (e.pointerType !== "mouse") return;
    if (!this.mouseLeftDown && !this.mouseRightDown) return;
    this.syncMouseChord(e);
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
    if (
      e.target instanceof HTMLElement &&
      (e.target.tagName === "INPUT" ||
        e.target.tagName === "TEXTAREA" ||
        e.target.tagName === "SELECT" ||
        e.target.isContentEditable)
    ) {
      return;
    }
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
