import {
  computePullPreview,
  computeThrowPreview,
  findBody,
  findThrowableTargets,
  isWithinThrowReach,
  type Body,
  type PullInput,
  type ThrowInput,
  type Vec2,
  type WorldState,
} from "../shared/physics";
import { screenToWorld, type AimOverlay, type ArenaTransform } from "./renderer";

export type DragKind = "dash" | "throw";

export interface ActiveDrag {
  kind: DragKind;
  pointerId: number;
  pointerType: string;
  /** Controlled wrestler ID. */
  playerId: string;
  /** Body being pulled (`playerId` for dash, opponent/dummy ID for throw). */
  targetId: string;
  startWorld: Vec2;
  currentWorld: Vec2;
  /** Offset from target body center where the pointer originally pressed. */
  anchorOffset: Vec2;
}

export interface PullControllerOptions {
  canvas: HTMLCanvasElement;
  getWorld: () => WorldState;
  getTransform: () => ArenaTransform;
  getControlledBodyId: () => string;
  isInputEnabled?: () => boolean;
  onPull: (input: PullInput) => void;
  onThrow: (input: ThrowInput) => void;
  onThrowSlipEmpty?: (throwerId: string, targetId: string) => void;
}

/**
 * Generous circular hit-test helper (wider on touch so edges are easy to aim).
 */
export function isWithinBodyHitArea(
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

/**
 * Determine whether a pointer press starts a self-dash or a close-range throw on an in-reach target.
 * Strictly inside a body takes priority over a neighbor's generous halo; ties break by normalized distance.
 */
export function pickDragTarget(
  world: WorldState,
  playerId: string,
  point: Vec2,
  pointerType: string,
): { kind: DragKind; body: Body } | null {
  const player = findBody(world, playerId);
  if (!player || player.isStatic || player.outOfRing) {
    return null;
  }

  const throwables = findThrowableTargets(world, playerId);
  const candidates: Array<{ kind: DragKind; body: Body }> = [
    { kind: "dash", body: player },
    ...throwables.map((body) => ({ kind: "throw" as const, body })),
  ];

  // Pass 1: strict interior hit (dist <= radius)
  let bestStrict: { kind: DragKind; body: Body; score: number } | null = null;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const dist = Math.hypot(point.x - c.body.x, point.y - c.body.y);
    if (dist <= c.body.radius) {
      const score = dist / Math.max(c.body.radius, 1);
      if (!bestStrict || score < bestStrict.score) {
        bestStrict = { kind: c.kind, body: c.body, score };
      }
    }
  }
  if (bestStrict) {
    return { kind: bestStrict.kind, body: bestStrict.body };
  }

  // Pass 2: generous rim halo hit
  let bestHalo: { kind: DragKind; body: Body; score: number } | null = null;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (
      !isWithinBodyHitArea(
        point,
        { x: c.body.x, y: c.body.y },
        c.body.radius,
        pointerType,
      )
    ) {
      continue;
    }
    const dist = Math.hypot(point.x - c.body.x, point.y - c.body.y);
    const score = dist / Math.max(c.body.radius, 1);
    if (!bestHalo || score < bestHalo.score) {
      bestHalo = { kind: c.kind, body: c.body, score };
    }
  }

  return bestHalo ? { kind: bestHalo.kind, body: bestHalo.body } : null;
}

export class DirectPullController {
  private readonly canvas: HTMLCanvasElement;
  private readonly getWorld: () => WorldState;
  private readonly getTransform: () => ArenaTransform;
  private readonly getControlledBodyId: () => string;
  private readonly isInputEnabled?: () => boolean;
  private readonly onPull: (input: PullInput) => void;
  private readonly onThrow: (input: ThrowInput) => void;
  private readonly onThrowSlipEmpty?: (throwerId: string, targetId: string) => void;

  private activeDrag: ActiveDrag | null = null;
  private capturedCanvasPointerId: number | null = null;

  constructor(options: PullControllerOptions) {
    this.canvas = options.canvas;
    this.getWorld = options.getWorld;
    this.getTransform = options.getTransform;
    this.getControlledBodyId = options.getControlledBodyId;
    this.isInputEnabled = options.isInputEnabled;
    this.onPull = options.onPull;
    this.onThrow = options.onThrow;
    this.onThrowSlipEmpty = options.onThrowSlipEmpty;

    this.canvas.addEventListener("pointerdown", this.handleCanvasPointerDown);
    this.canvas.addEventListener("pointermove", this.handleCanvasPointerMove);
    this.canvas.addEventListener("pointerup", this.handleCanvasPointerUp);
    this.canvas.addEventListener("pointercancel", this.handleCanvasPointerCancel);
    this.canvas.addEventListener("lostpointercapture", this.handleCanvasLostCapture);

    window.addEventListener("pointerup", this.handleWindowPointerUp);
    window.addEventListener("blur", this.handleWindowBlur);
  }

  /**
   * Called every animation frame while aiming so a throw immediately snaps into a weak
   * slipped tug the moment the opponent moves out of allowed throw reach.
   */
  public checkThrowReach(): void {
    if (!this.activeDrag || this.activeDrag.kind !== "throw") return;
    if (!this.isEnabled()) {
      this.cancel();
      return;
    }

    const world = this.getWorld();
    const thrower = findBody(world, this.activeDrag.playerId);
    const target = findBody(world, this.activeDrag.targetId);

    if (
      !thrower ||
      !target ||
      !isWithinThrowReach(thrower, target, world.config.throwReach)
    ) {
      this.breakThrowWithSlip(world);
    }
  }

  public getAimOverlay(): AimOverlay | null {
    if (!this.activeDrag || !this.isEnabled()) return null;
    const world = this.getWorld();
    const drag = this.activeDrag;

    const pullVector: Vec2 = {
      x: drag.currentWorld.x - drag.startWorld.x,
      y: drag.currentWorld.y - drag.startWorld.y,
    };

    if (drag.kind === "dash") {
      const body = findBody(world, drag.targetId);
      if (!body) return null;
      const preview = computePullPreview(
        body,
        drag.anchorOffset,
        pullVector,
        world.config,
      );
      return {
        kind: "dash",
        bodyId: body.id,
        preview,
      };
    }

    const thrower = findBody(world, drag.playerId);
    const target = findBody(world, drag.targetId);
    if (!thrower || !target) return null;
    const preview = computeThrowPreview(
      thrower,
      target,
      drag.anchorOffset,
      pullVector,
      world.config,
    );
    return {
      kind: "throw",
      throwerId: thrower.id,
      targetId: target.id,
      preview,
    };
  }

  public cancel(): void {
    this.activeDrag = null;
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
  }

  public destroy(): void {
    this.cancel();
    this.canvas.removeEventListener("pointerdown", this.handleCanvasPointerDown);
    this.canvas.removeEventListener("pointermove", this.handleCanvasPointerMove);
    this.canvas.removeEventListener("pointerup", this.handleCanvasPointerUp);
    this.canvas.removeEventListener("pointercancel", this.handleCanvasPointerCancel);
    this.canvas.removeEventListener("lostpointercapture", this.handleCanvasLostCapture);

    window.removeEventListener("pointerup", this.handleWindowPointerUp);
    window.removeEventListener("blur", this.handleWindowBlur);
  }

  private isEnabled(): boolean {
    return this.isInputEnabled ? this.isInputEnabled() : true;
  }

  private breakThrowWithSlip(world: WorldState): void {
    const drag = this.activeDrag;
    if (!drag || drag.kind !== "throw") return;

    this.activeDrag = null;
    this.releaseCanvasPointer(drag.pointerId);

    const pullVector: Vec2 = {
      x: drag.currentWorld.x - drag.startWorld.x,
      y: drag.currentWorld.y - drag.startWorld.y,
    };

    if (Math.hypot(pullVector.x, pullVector.y) >= world.config.minPullDistance) {
      this.onThrow({
        throwerId: drag.playerId,
        targetId: drag.targetId,
        anchorOffset: drag.anchorOffset,
        pullVector,
        slipped: true,
      });
    } else {
      this.onThrowSlipEmpty?.(drag.playerId, drag.targetId);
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
    const playerId = this.getControlledBodyId();
    const startWorld = this.getPointerWorld(e);
    const picked = pickDragTarget(world, playerId, startWorld, e.pointerType);
    if (!picked) return;

    this.activeDrag = {
      kind: picked.kind,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      playerId,
      targetId: picked.body.id,
      startWorld,
      currentWorld: startWorld,
      anchorOffset: {
        x: startWorld.x - picked.body.x,
        y: startWorld.y - picked.body.y,
      },
    };
  }

  private finishDrag(e: PointerEvent): void {
    if (!this.activeDrag || e.pointerId !== this.activeDrag.pointerId) return;

    const currentWorld = this.getPointerWorld(e);
    const drag = this.activeDrag;
    this.activeDrag = null;
    this.releaseCanvasPointer(e.pointerId);

    const pullVector: Vec2 = {
      x: currentWorld.x - drag.startWorld.x,
      y: currentWorld.y - drag.startWorld.y,
    };

    if (drag.kind === "dash") {
      this.onPull({
        bodyId: drag.targetId,
        anchorOffset: drag.anchorOffset,
        pullVector,
      });
      return;
    }

    const world = this.getWorld();
    const thrower = findBody(world, drag.playerId);
    const target = findBody(world, drag.targetId);
    const inReach =
      Boolean(thrower && target) &&
      isWithinThrowReach(thrower!, target!, world.config.throwReach);

    if (!inReach) {
      if (Math.hypot(pullVector.x, pullVector.y) >= world.config.minPullDistance) {
        this.onThrow({
          throwerId: drag.playerId,
          targetId: drag.targetId,
          anchorOffset: drag.anchorOffset,
          pullVector,
          slipped: true,
        });
      } else {
        this.onThrowSlipEmpty?.(drag.playerId, drag.targetId);
      }
      return;
    }

    this.onThrow({
      throwerId: drag.playerId,
      targetId: drag.targetId,
      anchorOffset: drag.anchorOffset,
      pullVector,
    });
  }

  private readonly handleCanvasPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === "mouse" && e.button !== 0) return;

    this.tryStartDrag(e);
    if (this.activeDrag && this.activeDrag.pointerId === e.pointerId) {
      this.captureCanvasPointer(e.pointerId);
    }
  };

  private readonly handleCanvasPointerMove = (e: PointerEvent): void => {
    if (!this.activeDrag || e.pointerId !== this.activeDrag.pointerId) return;
    if (e.pointerType === "mouse" && (e.buttons & 1) === 0) {
      this.finishDrag(e);
      return;
    }
    this.activeDrag.currentWorld = this.getPointerWorld(e);
    if (this.activeDrag.kind === "throw") {
      this.checkThrowReach();
    }
  };

  private readonly handleCanvasPointerUp = (e: PointerEvent): void => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    this.finishDrag(e);
  };

  private readonly handleCanvasPointerCancel = (e: PointerEvent): void => {
    if (this.activeDrag && e.pointerId === this.activeDrag.pointerId) {
      this.activeDrag = null;
      this.releaseCanvasPointer(e.pointerId);
    }
  };

  private readonly handleCanvasLostCapture = (e: PointerEvent): void => {
    if (this.capturedCanvasPointerId === e.pointerId) {
      this.capturedCanvasPointerId = null;
    }
    if (this.activeDrag?.pointerId === e.pointerId) {
      this.activeDrag = null;
    }
  };

  private readonly handleWindowPointerUp = (e: PointerEvent): void => {
    if (!this.activeDrag || e.pointerId !== this.activeDrag.pointerId) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    this.finishDrag(e);
  };

  private readonly handleWindowBlur = (): void => {
    this.cancel();
  };
}
