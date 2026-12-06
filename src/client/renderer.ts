import { ARENA_SIZE } from "../shared/constants";
import type { TopknotId } from "../shared/customization";
import {
  createBody,
  type Body,
  type CollisionEvent,
  type PhysicsConfig,
  type PullResult,
  type ThrowResult,
  type Vec2,
  type WorldState,
} from "../shared/physics";

import { drawDohyoCached } from "./dohyo";
import type { FxParticle, FxShockwave, FxState, FxTrail } from "./fx";

export interface ArenaTransform {
  /** Canvas CSS width in pixels. */
  cssWidth: number;
  /** Canvas CSS height in pixels. */
  cssHeight: number;
  /** Pixel scale factor from logical arena units to CSS pixels. */
  scale: number;
  /** Center X of the ring in CSS pixels. */
  centerX: number;
  /** Center Y of the ring in CSS pixels. */
  centerY: number;
  /** Backing store pixel ratio (clamped for performance). */
  dpr: number;
}

export type AimOverlay =
  | {
      kind: "dash";
      bodyId: string;
      preview: PullResult;
    }
  | {
      kind: "throw";
      throwerId: string;
      targetId: string;
      preview: ThrowResult;
    };

export interface ImpactFlash {
  x: number;
  y: number;
  age: number;
  maxAge: number;
  strength: number;
}

export interface WrestlerStyle {
  mawashiColor: string;
  mawashiTrimColor?: string;
  bodyLightColor?: string;
  bodyDarkColor?: string;
  shoulderColor?: string;
  topknotStyle?: TopknotId;
  hairColor?: string;
  eyeColor?: string;
}

export interface RenderOptions {
  playerId: string;
  aim: AimOverlay | null;
  impacts: readonly ImpactFlash[];
  fx?: FxState;
  throwableTargetIds?: readonly string[];
  bodyLabels?: Readonly<Record<string, string>>;
  bodyStyles?: Readonly<Record<string, WrestlerStyle>>;
}

/**
 * Tighter logical span used on narrow portrait phone screens so the full circular
 * dohyo (RING_RADIUS = 230 + straw rope bales + cardinal tokudawara up to ~250)
 * fills the phone width cleanly without wasting space on the outer square borders.
 */
export const MOBILE_PORTRAIT_ARENA_SPAN = 516;
export const MOBILE_PORTRAIT_MAX_WIDTH = 600;
const ARENA_FLOOR_COLOR = "#5c3b22";

export function isMobilePortraitViewport(
  viewportWidth: number,
  viewportHeight: number,
): boolean {
  return viewportWidth <= MOBILE_PORTRAIT_MAX_WIDTH && viewportHeight > viewportWidth;
}

export function computeArenaTransform(
  cssWidth: number,
  cssHeight: number,
  dpr: number = 1,
  options: { mobilePortrait?: boolean } = {},
): ArenaTransform {
  const safeW = Math.max(cssWidth, 1);
  const safeH = Math.max(cssHeight, 1);
  const arenaSpan = options.mobilePortrait ? MOBILE_PORTRAIT_ARENA_SPAN : ARENA_SIZE;
  const scale = Math.min(safeW, safeH) / arenaSpan;
  return {
    cssWidth: safeW,
    cssHeight: safeH,
    scale,
    centerX: safeW / 2,
    centerY: safeH / 2,
    dpr: Math.min(Math.max(dpr, 1), 2),
  };
}

export function screenToWorld(
  screenX: number,
  screenY: number,
  transform: ArenaTransform,
): Vec2 {
  return {
    x: (screenX - transform.centerX) / transform.scale,
    y: (screenY - transform.centerY) / transform.scale,
  };
}

export function worldToScreen(
  worldX: number,
  worldY: number,
  transform: ArenaTransform,
): Vec2 {
  return {
    x: transform.centerX + worldX * transform.scale,
    y: transform.centerY + worldY * transform.scale,
  };
}

export function syncCanvasSize(canvas: HTMLCanvasElement): ArenaTransform {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssWidth = Math.max(Math.round(rect.width), 1);
  const cssHeight = Math.max(Math.round(rect.height), 1);
  const targetWidth = Math.round(cssWidth * dpr);
  const targetHeight = Math.round(cssHeight * dpr);

  if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
    canvas.width = targetWidth;
    canvas.height = targetHeight;
  }

  const mobilePortrait =
    typeof window !== "undefined" &&
    isMobilePortraitViewport(window.innerWidth, window.innerHeight);

  return computeArenaTransform(cssWidth, cssHeight, dpr, { mobilePortrait });
}

export function createImpactFlash(event: CollisionEvent): ImpactFlash {
  return {
    x: event.contactX,
    y: event.contactY,
    age: 0,
    maxAge: 0.24,
    strength: Math.min(event.impactSpeed / 360, 1.25),
  };
}

function computeAirLift(body: Body, throwAirDuration: number): number {
  if (body.thrownTimer <= 0 || throwAirDuration <= 0) return 0;
  const u = Math.min(Math.max(body.thrownTimer / throwAirDuration, 0), 1);
  const speed = Math.hypot(body.vx, body.vy);
  const speedFactor = Math.min(Math.max(speed / 340, 0.35), 1);
  return Math.sin(Math.PI * u) * speedFactor;
}

function drawRoundedPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  const r = Math.min(height / 2, width / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.arcTo(x + width, y, x + width, y + r, r);
  ctx.lineTo(x + width, y + height - r);
  ctx.arcTo(x + width, y + height, x + width - r, y + height, r);
  ctx.lineTo(x + r, y + height);
  ctx.arcTo(x, y + height, x, y + height - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

function drawStaminaBar(
  ctx: CanvasRenderingContext2D,
  body: Body,
  config: PhysicsConfig,
  previewCost: number = 0,
  isThrowPreview: boolean = false,
): void {
  if (body.outOfRing) return;

  const barW = 48;
  const barH = 4.5;
  const barX = body.x - barW / 2;
  const barY = body.y + body.radius + 18;

  const activeCooldown = isThrowPreview ? body.throwCooldown > 0 : body.dashCooldown > 0;
  const minCost = isThrowPreview ? config.minThrowStaminaCost : config.minDashStaminaCost;
  const requiredCost = previewCost > 0 ? previewCost : minCost;
  const canAct = !activeCooldown && body.stamina + 1e-6 >= requiredCost;

  ctx.save();

  // Dark translucent pill track under the player's name
  drawRoundedPill(ctx, barX, barY, barW, barH);
  ctx.fillStyle = "rgba(20, 12, 6, 0.52)";
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(255, 243, 214, 0.22)";
  ctx.stroke();

  // Clip inner fills cleanly to the rounded pill shape
  ctx.save();
  drawRoundedPill(ctx, barX, barY, barW, barH);
  ctx.clip();

  const fillW = Math.max(0, Math.min(body.stamina, 1)) * barW;
  if (fillW > 0.5) {
    ctx.fillStyle = canAct
      ? "#34d399"
      : activeCooldown
        ? isThrowPreview
          ? "#c084fc"
          : "#f59e0b"
        : "#f87171";
    ctx.fillRect(barX, barY, fillW, barH);
  }

  // Live stamina spend preview slice while aiming a dash or throw
  if (previewCost > 0) {
    const affordable = body.stamina + 1e-6 >= previewCost;
    const previewStart = affordable
      ? Math.max(0, body.stamina - previewCost) * barW
      : 0;
    const previewEnd = affordable
      ? Math.min(body.stamina, 1) * barW
      : Math.min(Math.max(body.stamina, previewCost), 1) * barW;
    ctx.fillStyle = affordable
      ? isThrowPreview
        ? "rgba(232, 121, 249, 0.92)"
        : "rgba(251, 191, 36, 0.92)"
      : "rgba(239, 68, 68, 0.88)";
    ctx.fillRect(barX + previewStart, barY, Math.max(0, previewEnd - previewStart), barH);
  }

  ctx.restore();
  ctx.restore();
}

/**
 * Compute maximum affordable pull length along the arrow shaft for diegetic stamina cutoff cues.
 */
function computeAffordablePullLength(
  stamina: number,
  minCost: number,
  maxCost: number,
  config: PhysicsConfig,
): number {
  if (stamina + 1e-6 < minCost) return 0;
  const span = Math.max(maxCost - minCost, 1e-6);
  const maxStrength = Math.min(1, Math.max(0, (stamina - minCost) / span));
  return Math.max(config.minPullDistance, maxStrength * config.maxPullDistance);
}

function drawWrestlerBody(
  ctx: CanvasRenderingContext2D,
  body: Body,
  isPlayer: boolean,
  style?: WrestlerStyle,
  liftFrac: number = 0,
): void {
  const r = body.radius;

  ctx.save();
  ctx.translate(body.x, body.y);
  if (body.outOfRing) {
    ctx.globalAlpha = 0.65;
  }

  // Ground shadow (unrotated so light stays top-down; expands & softens when thrown airborne)
  ctx.beginPath();
  ctx.arc(0, 5 + liftFrac * 10, r * (1 + liftFrac * 0.06), 0, Math.PI * 2);
  ctx.fillStyle = `rgba(0, 0, 0, ${(0.28 - liftFrac * 0.1).toFixed(3)})`;
  ctx.fill();

  if (liftFrac > 0.01) {
    ctx.translate(0, -liftFrac * 6);
    const liftScale = 1 + liftFrac * 0.12;
    ctx.scale(liftScale, liftScale);
  }

  ctx.rotate(body.angle);

  // Subtle shoulder silhouette accents so spin reads effortlessly
  ctx.beginPath();
  ctx.arc(r * 0.12, -r * 0.62, r * 0.34, 0, Math.PI * 2);
  ctx.arc(r * 0.12, r * 0.62, r * 0.34, 0, Math.PI * 2);
  ctx.fillStyle = style?.shoulderColor ?? (isPlayer ? "#ebb18a" : "#e2a984");
  ctx.fill();

  // Main circular body
  const bodyGrad = ctx.createRadialGradient(-r * 0.25, -r * 0.25, r * 0.1, 0, 0, r);
  bodyGrad.addColorStop(0, style?.bodyLightColor ?? (isPlayer ? "#fbd0b0" : "#f2c3a2"));
  bodyGrad.addColorStop(1, style?.bodyDarkColor ?? (isPlayer ? "#e4a47a" : "#d6946c"));
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = bodyGrad;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#5c3a21";
  ctx.stroke();

  // Mawashi (belt) wrapping back/sides
  const mawashiColor = style?.mawashiColor ?? (isPlayer ? "#d9463e" : "#2563eb");
  ctx.beginPath();
  ctx.arc(0, 0, r - 4, Math.PI * 0.58, Math.PI * 1.42);
  ctx.strokeStyle = mawashiColor;
  ctx.lineWidth = 10;
  ctx.lineCap = "round";
  ctx.stroke();

  if (style?.mawashiTrimColor) {
    ctx.beginPath();
    ctx.arc(0, 0, r - 4, Math.PI * 0.64, Math.PI * 1.36);
    ctx.strokeStyle = style.mawashiTrimColor;
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.stroke();
  }

  // Mawashi center knot at the back (-X)
  ctx.beginPath();
  ctx.arc(-r + 4, 0, 5.5, 0, Math.PI * 2);
  ctx.fillStyle = mawashiColor;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = style?.mawashiTrimColor ?? "#451412";
  ctx.stroke();

  // Eyes facing forward (+X) with crisp iris, pupil, and highlight
  const hairColor = style?.hairColor ?? "#1f1a17";
  const eyeColor = style?.eyeColor ?? "#231b17";

  for (const side of [-1, 1]) {
    const ex = r * 0.49;
    const ey = side * r * 0.24;

    // Subtle white sclera ring so eyes read clearly against all skin tones
    ctx.beginPath();
    ctx.arc(ex, ey, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = "#faf6f0";
    ctx.fill();

    // Colored iris
    ctx.beginPath();
    ctx.arc(ex + 0.4, ey, 3.0, 0, Math.PI * 2);
    ctx.fillStyle = eyeColor;
    ctx.fill();

    // Dark pupil
    ctx.beginPath();
    ctx.arc(ex + 0.7, ey, 1.4, 0, Math.PI * 2);
    ctx.fillStyle = "#14100e";
    ctx.fill();

    // Tiny catchlight glint
    ctx.beginPath();
    ctx.arc(ex - 0.3, ey - 1.0, 0.85, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
    ctx.fill();
  }

  // Determined brows sitting cleanly on the forehead ridge above/behind the eyes
  ctx.strokeStyle = hairColor;
  ctx.lineWidth = 2.2;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(r * 0.27, -r * 0.37);
  ctx.lineTo(r * 0.35, -r * 0.12);
  ctx.moveTo(r * 0.27, r * 0.37);
  ctx.lineTo(r * 0.35, r * 0.12);
  ctx.stroke();

  // Topknot style
  const topknot = style?.topknotStyle ?? "chonmage";
  if (topknot === "chonmage") {
    ctx.beginPath();
    ctx.ellipse(2, 0, r * 0.3, r * 0.2, 0, 0, Math.PI * 2);
    ctx.fillStyle = hairColor;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(-r * 0.22, 0, r * 0.16, 0, Math.PI * 2);
    ctx.fillStyle = hairColor;
    ctx.fill();
    ctx.strokeStyle = "#f5efe6";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-r * 0.12, -r * 0.12);
    ctx.lineTo(-r * 0.12, r * 0.12);
    ctx.stroke();
  } else if (topknot === "oicho") {
    // Ceremonial ginkgo-leaf fan topknot (oicho-mage)
    ctx.fillStyle = hairColor;
    ctx.beginPath();
    ctx.arc(-r * 0.18, 0, r * 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-r * 0.08, 0);
    ctx.quadraticCurveTo(r * 0.18, -r * 0.34, r * 0.28, -r * 0.18);
    ctx.quadraticCurveTo(r * 0.34, 0, r * 0.28, r * 0.18);
    ctx.quadraticCurveTo(r * 0.18, r * 0.34, -r * 0.08, 0);
    ctx.fill();
    // Gold hair tie
    ctx.strokeStyle = "#fbbf24";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-r * 0.06, -r * 0.14);
    ctx.lineTo(-r * 0.06, r * 0.14);
    ctx.stroke();
  } else if (topknot === "wild") {
    // Spiky warrior hair mane
    ctx.fillStyle = hairColor;
    ctx.beginPath();
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      const outer = r * (i % 2 === 0 ? 0.42 : 0.34);
      const inner = r * 0.2;
      const ox = -r * 0.05 + Math.cos(a) * outer;
      const oy = Math.sin(a) * outer;
      const ix = -r * 0.05 + Math.cos(a + Math.PI / 9) * inner;
      const iy = Math.sin(a + Math.PI / 9) * inner;
      if (i === 0) ctx.moveTo(ox, oy);
      else ctx.lineTo(ox, oy);
      ctx.lineTo(ix, iy);
    }
    ctx.closePath();
    ctx.fill();
  } else if (topknot === "shaved") {
    // Smooth monk-style sheen highlight
    ctx.beginPath();
    ctx.ellipse(-r * 0.08, -r * 0.16, r * 0.16, r * 0.09, -0.35, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255, 255, 255, 0.35)";
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Render a live standalone wrestler preview inside the Customization modal mini-canvas.
 */
export function drawWrestlerPreview(
  ctx: CanvasRenderingContext2D,
  cssSize: number,
  dpr: number,
  style: WrestlerStyle,
  angle: number,
): void {
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssSize, cssSize);

  const cx = cssSize / 2;
  const cy = cssSize / 2;
  const ringR = cssSize * 0.44;

  // Mini dohyo clay medallion backdrop
  const bgGrad = ctx.createRadialGradient(cx - 8, cy - 8, 6, cx, cy, ringR);
  bgGrad.addColorStop(0, "#f5ddb2");
  bgGrad.addColorStop(0.8, "#dfb77b");
  bgGrad.addColorStop(1, "#c89a5c");
  ctx.beginPath();
  ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
  ctx.fillStyle = bgGrad;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#b88a3a";
  ctx.stroke();

  const scale = cssSize / 120;
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);

  const previewBody = createBody({
    id: "preview",
    kind: "wrestler",
    x: 0,
    y: 0,
    angle,
    radius: 34,
  });
  drawWrestlerBody(ctx, previewBody, true, style);

  ctx.restore();
}

function drawBarrelBody(
  ctx: CanvasRenderingContext2D,
  body: Body,
  liftFrac: number = 0,
): void {
  const r = body.radius;

  ctx.save();
  ctx.translate(body.x, body.y);
  if (body.outOfRing) {
    ctx.globalAlpha = 0.6;
  }

  // Heavy grounded drop shadow
  ctx.beginPath();
  ctx.arc(0, 6 + liftFrac * 9, r * (1 + liftFrac * 0.05), 0, Math.PI * 2);
  ctx.fillStyle = `rgba(0, 0, 0, ${(0.34 - liftFrac * 0.1).toFixed(3)})`;
  ctx.fill();

  if (liftFrac > 0.01) {
    ctx.translate(0, -liftFrac * 5);
    const liftScale = 1 + liftFrac * 0.1;
    ctx.scale(liftScale, liftScale);
  }

  ctx.rotate(body.angle);

  // Oak barrel top
  const barrelGrad = ctx.createRadialGradient(-r * 0.25, -r * 0.25, r * 0.1, 0, 0, r);
  barrelGrad.addColorStop(0, "#9c6639");
  barrelGrad.addColorStop(1, "#5c361a");
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = barrelGrad;
  ctx.fill();

  // Plank seams (makes rotation clearly visible)
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r - 6, 0, Math.PI * 2);
  ctx.clip();
  ctx.strokeStyle = "rgba(42, 22, 8, 0.55)";
  ctx.lineWidth = 2;
  for (let offset = -r + 12; offset < r; offset += 12) {
    ctx.beginPath();
    ctx.moveTo(-r, offset);
    ctx.lineTo(r, offset);
    ctx.stroke();
  }
  ctx.restore();

  // Heavy iron outer hoop
  ctx.beginPath();
  ctx.arc(0, 0, r - 2.5, 0, Math.PI * 2);
  ctx.strokeStyle = "#374151";
  ctx.lineWidth = 6;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.strokeStyle = "#1f2937";
  ctx.lineWidth = 2;
  ctx.stroke();

  // Iron rivets around the hoop
  ctx.fillStyle = "#9ca3af";
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * (r - 2.5), Math.sin(a) * (r - 2.5), 2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Center iron boss + orientation notch
  ctx.beginPath();
  ctx.arc(0, 0, 9, 0, Math.PI * 2);
  ctx.fillStyle = "#374151";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#111827";
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(r * 0.45, 0, 3.5, 0, Math.PI * 2);
  ctx.fillStyle = "#d97706";
  ctx.fill();

  ctx.restore();
}

function drawTeppoPost(ctx: CanvasRenderingContext2D, body: Body): void {
  const r = body.radius;

  ctx.save();
  ctx.translate(body.x, body.y);

  // Bolted stone/clay anchor ring showing the post is immovable
  ctx.beginPath();
  ctx.arc(0, 0, r + 5, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(42, 24, 12, 0.38)";
  ctx.fill();

  // Cedar wood core
  const woodGrad = ctx.createRadialGradient(-4, -4, 2, 0, 0, r);
  woodGrad.addColorStop(0, "#d49b63");
  woodGrad.addColorStop(0.75, "#9c6230");
  woodGrad.addColorStop(1, "#6b3e1a");
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = woodGrad;
  ctx.fill();

  // Concentric tree growth rings
  ctx.strokeStyle = "rgba(82, 44, 16, 0.45)";
  ctx.lineWidth = 1.6;
  for (const frac of [0.28, 0.54, 0.78]) {
    ctx.beginPath();
    ctx.arc(0, 0, r * frac, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Braided rope collar around rim
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.strokeStyle = "#c9973e";
  ctx.lineWidth = 5;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.setLineDash([5, 5]);
  ctx.strokeStyle = "#5c3a14";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.restore();
}

function drawDummyBody(
  ctx: CanvasRenderingContext2D,
  body: Body,
  liftFrac: number = 0,
): void {
  const r = body.radius;

  ctx.save();
  ctx.translate(body.x, body.y);
  if (body.outOfRing) {
    ctx.globalAlpha = 0.6;
  }

  // Shadow
  ctx.beginPath();
  ctx.arc(0, 5 + liftFrac * 10, r * (1 + liftFrac * 0.06), 0, Math.PI * 2);
  ctx.fillStyle = `rgba(0, 0, 0, ${(0.24 - liftFrac * 0.08).toFixed(3)})`;
  ctx.fill();

  if (liftFrac > 0.01) {
    ctx.translate(0, -liftFrac * 6);
    const liftScale = 1 + liftFrac * 0.12;
    ctx.scale(liftScale, liftScale);
  }

  ctx.rotate(body.angle);

  // Woven straw/burlap dummy body
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = "#d9b46c";
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#5c3a21";
  ctx.stroke();

  // Rotation cross lines so spin on the dummy is unmistakably visible
  ctx.strokeStyle = "rgba(92, 58, 33, 0.45)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-r * 0.72, 0);
  ctx.lineTo(r * 0.72, 0);
  ctx.moveTo(0, -r * 0.72);
  ctx.lineTo(0, r * 0.72);
  ctx.stroke();

  // Blue training sash on the rim
  ctx.beginPath();
  ctx.arc(0, 0, r - 4, Math.PI * 0.65, Math.PI * 1.35);
  ctx.strokeStyle = "#2563eb";
  ctx.lineWidth = 9;
  ctx.lineCap = "round";
  ctx.stroke();

  // Simple painted dummy target face (+X)
  ctx.strokeStyle = "#3f2614";
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(r * 0.34, -r * 0.26);
  ctx.lineTo(r * 0.48, -r * 0.14);
  ctx.moveTo(r * 0.48, -r * 0.26);
  ctx.lineTo(r * 0.34, -r * 0.14);
  ctx.moveTo(r * 0.34, r * 0.14);
  ctx.lineTo(r * 0.48, r * 0.26);
  ctx.moveTo(r * 0.48, r * 0.14);
  ctx.lineTo(r * 0.34, r * 0.26);
  ctx.stroke();

  // Center rope knot
  ctx.beginPath();
  ctx.arc(0, 0, 6, 0, Math.PI * 2);
  ctx.fillStyle = "#8a5a2b";
  ctx.fill();

  ctx.restore();
}

function drawAimOverlay(
  ctx: CanvasRenderingContext2D,
  body: Body,
  preview: PullResult,
  config: PhysicsConfig,
): void {
  const anchorX = body.x + preview.clampedAnchor.x;
  const anchorY = body.y + preview.clampedAnchor.y;
  const tipX = anchorX + preview.clampedPull.x;
  const tipY = anchorY + preview.clampedPull.y;

  const isReady = preview.applied;
  const belowMin = preview.reason === "below_threshold";
  const onCooldown = preview.reason === "cooldown";
  const lackStamina = preview.reason === "insufficient_stamina";

  // Color shifts from amber to fiery red as pull strength increases; muted when blocked
  const readyColor =
    preview.strength > 0.78
      ? "#ef4444"
      : preview.strength > 0.42
        ? "#f97316"
        : "#fbbf24";
  const primaryColor = isReady ? readyColor : "rgba(248, 113, 113, 0.52)";

  ctx.save();

  // Lever-arm line from body center to clamped anchor point
  if (Math.hypot(preview.clampedAnchor.x, preview.clampedAnchor.y) > 3) {
    ctx.beginPath();
    ctx.moveTo(body.x, body.y);
    ctx.lineTo(anchorX, anchorY);
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.7)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Anchor dot on wrestler
  ctx.beginPath();
  ctx.arc(anchorX, anchorY, 6, 0, Math.PI * 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = isReady ? readyColor : onCooldown ? "#f59e0b" : "#ef4444";
  ctx.stroke();

  if (belowMin) {
    ctx.restore();
    return;
  }

  const pullLen = Math.hypot(preview.clampedPull.x, preview.clampedPull.y);
  if (pullLen > 1) {
    const dirX = preview.clampedPull.x / pullLen;
    const dirY = preview.clampedPull.y / pullLen;
    const perpX = -dirY;
    const perpY = dirX;
    const headLen = Math.min(18, 9 + preview.strength * 10);
    const shaftLen = Math.max(0, pullLen - headLen * 0.65);
    const shaftEndX = anchorX + dirX * shaftLen;
    const shaftEndY = anchorY + dirY * shaftLen;

    // Outer dark halo for high contrast on bright sand
    ctx.beginPath();
    ctx.moveTo(anchorX, anchorY);
    ctx.lineTo(shaftEndX, shaftEndY);
    ctx.strokeStyle = isReady ? "rgba(20, 12, 6, 0.45)" : "rgba(20, 12, 6, 0.28)";
    ctx.lineWidth = 8.5;
    ctx.lineCap = "round";
    ctx.stroke();

    if (lackStamina) {
      // Diegetic stamina cutoff directly on the arrow shaft: solid up to affordable length, dashed red past it
      const affordLen = Math.min(
        shaftLen,
        computeAffordablePullLength(
          body.stamina,
          config.minDashStaminaCost,
          config.dashStaminaCost,
          config,
        ),
      );
      const cutX = anchorX + dirX * affordLen;
      const cutY = anchorY + dirY * affordLen;

      if (affordLen > 2) {
        ctx.beginPath();
        ctx.moveTo(anchorX, anchorY);
        ctx.lineTo(cutX, cutY);
        ctx.strokeStyle = "rgba(251, 191, 36, 0.82)";
        ctx.lineWidth = 5;
        ctx.lineCap = "round";
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.moveTo(cutX, cutY);
      ctx.lineTo(shaftEndX, shaftEndY);
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = "rgba(239, 68, 68, 0.85)";
      ctx.lineWidth = 4.6;
      ctx.lineCap = "round";
      ctx.stroke();
      ctx.setLineDash([]);

      // Perpendicular cutoff tick showing the exact pull length currently affordable
      if (affordLen > 2 && affordLen < shaftLen - 2) {
        ctx.beginPath();
        ctx.moveTo(cutX + perpX * 7, cutY + perpY * 7);
        ctx.lineTo(cutX - perpX * 7, cutY - perpY * 7);
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2.4;
        ctx.lineCap = "round";
        ctx.stroke();
      }
    } else if (onCooldown && config.dashCooldownSeconds > 0) {
      // Diegetic cooldown recharge fill creeping up the shaft toward the arrowhead
      const readyFrac = Math.min(
        1,
        Math.max(0, 1 - body.dashCooldown / config.dashCooldownSeconds),
      );
      const fillEndX = anchorX + dirX * (shaftLen * readyFrac);
      const fillEndY = anchorY + dirY * (shaftLen * readyFrac);

      ctx.beginPath();
      ctx.moveTo(anchorX, anchorY);
      ctx.lineTo(shaftEndX, shaftEndY);
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = "rgba(251, 191, 36, 0.36)";
      ctx.lineWidth = 4.8;
      ctx.lineCap = "round";
      ctx.stroke();
      ctx.setLineDash([]);

      if (readyFrac > 0.04) {
        ctx.beginPath();
        ctx.moveTo(anchorX, anchorY);
        ctx.lineTo(fillEndX, fillEndY);
        ctx.strokeStyle = "rgba(251, 191, 36, 0.88)";
        ctx.lineWidth = 5;
        ctx.lineCap = "round";
        ctx.stroke();
      }
    } else {
      // Ready solid force shaft
      ctx.beginPath();
      ctx.moveTo(anchorX, anchorY);
      ctx.lineTo(shaftEndX, shaftEndY);
      ctx.strokeStyle = primaryColor;
      ctx.lineWidth = 5;
      ctx.lineCap = "round";
      ctx.stroke();
    }

    // Arrowhead
    const headHalfW = headLen * 0.56;
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(
      tipX - dirX * headLen + perpX * headHalfW,
      tipY - dirY * headLen + perpY * headHalfW,
    );
    ctx.lineTo(
      tipX - dirX * headLen - perpX * headHalfW,
      tipY - dirY * headLen - perpY * headHalfW,
    );
    ctx.closePath();
    ctx.fillStyle = isReady
      ? readyColor
      : onCooldown
        ? "rgba(251, 191, 36, 0.45)"
        : "rgba(239, 68, 68, 0.65)";
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "rgba(20, 12, 6, 0.55)";
    ctx.stroke();

    // Curved spin indicator hugging the wrestler when pulling off-center
    if (preview.leverFraction >= 0.08 && Math.abs(preview.deltaAngularVelocity) > 0.25) {
      const spinSign = Math.sign(preview.deltaAngularVelocity); // +1 = CW, -1 = CCW
      const spinRadius = body.radius + 11;
      const sweep = (0.35 + preview.leverFraction * preview.strength * 1.15) * spinSign;
      const baseAngle = Math.atan2(preview.clampedAnchor.y, preview.clampedAnchor.x);
      const endAngle = baseAngle + sweep;

      ctx.beginPath();
      ctx.arc(body.x, body.y, spinRadius, baseAngle, endAngle, spinSign < 0);
      ctx.strokeStyle = isReady ? "#38bdf8" : "rgba(56, 189, 248, 0.42)";
      ctx.lineWidth = 3.5;
      ctx.lineCap = "round";
      ctx.stroke();

      // Spin arrowhead at endAngle
      const ex = body.x + Math.cos(endAngle) * spinRadius;
      const ey = body.y + Math.sin(endAngle) * spinRadius;
      const tangX = -Math.sin(endAngle) * spinSign;
      const tangY = Math.cos(endAngle) * spinSign;
      const radX = Math.cos(endAngle);
      const radY = Math.sin(endAngle);
      const sHead = 7;

      ctx.beginPath();
      ctx.moveTo(ex + tangX * 2, ey + tangY * 2);
      ctx.lineTo(ex - tangX * sHead + radX * 4, ey - tangY * sHead + radY * 4);
      ctx.lineTo(ex - tangX * sHead - radX * 4, ey - tangY * sHead - radY * 4);
      ctx.closePath();
      ctx.fillStyle = isReady ? "#38bdf8" : "rgba(56, 189, 248, 0.42)";
      ctx.fill();
    }
  }

  ctx.restore();
}

function drawImpacts(
  ctx: CanvasRenderingContext2D,
  impacts: readonly ImpactFlash[],
): void {
  for (let i = 0; i < impacts.length; i++) {
    const imp = impacts[i];
    const t = Math.min(imp.age / imp.maxAge, 1);
    const alpha = (1 - t) * 0.75;
    const radius = 8 + t * (22 + imp.strength * 18);

    ctx.save();
    ctx.beginPath();
    ctx.arc(imp.x, imp.y, radius, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(255, 245, 210, ${alpha.toFixed(3)})`;
    ctx.lineWidth = Math.max(1, (1 - t) * 4);
    ctx.stroke();
    ctx.restore();
  }
}

function drawThrowReachIndicator(
  ctx: CanvasRenderingContext2D,
  player: Body,
  target: Body,
): void {
  const angleToPlayer = Math.atan2(player.y - target.y, player.x - target.x);
  ctx.save();
  ctx.translate(target.x, target.y);

  // Subtle violet dashed halo signaling the opponent can be dragged to throw
  ctx.beginPath();
  ctx.arc(0, 0, target.radius + 7, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(168, 85, 247, 0.55)";
  ctx.lineWidth = 2.5;
  ctx.setLineDash([6, 6]);
  ctx.lineCap = "round";
  ctx.stroke();

  // Brighter facing grip arc on the side closest to the player
  ctx.beginPath();
  ctx.arc(0, 0, target.radius + 7, angleToPlayer - 0.75, angleToPlayer + 0.75);
  ctx.strokeStyle = "rgba(216, 180, 254, 0.95)";
  ctx.lineWidth = 3.8;
  ctx.setLineDash([]);
  ctx.lineCap = "round";
  ctx.stroke();

  ctx.restore();
}

function drawThrowAimOverlay(
  ctx: CanvasRenderingContext2D,
  thrower: Body,
  target: Body,
  preview: ThrowResult,
  config: PhysicsConfig,
  throwerStyle?: WrestlerStyle,
): void {
  const anchorX = target.x + preview.clampedAnchor.x;
  const anchorY = target.y + preview.clampedAnchor.y;
  const tipX = anchorX + preview.clampedPull.x;
  const tipY = anchorY + preview.clampedPull.y;

  const isReady = preview.applied;
  const belowMin = preview.reason === "below_threshold";

  // Distinct electric violet -> royal purple -> vivid magenta color ramp (unmistakable vs amber/red dash)
  const primaryColor = isReady
    ? preview.strength > 0.76
      ? "#d946ef"
      : preview.strength > 0.42
        ? "#a855f7"
        : "#8b5cf6"
    : "rgba(192, 132, 252, 0.48)";

  // Compute grip tension as rimGap approaches throwReach
  const reachFrac = Math.min(Math.max(preview.rimGap / Math.max(config.throwReach, 1), 0), 1);
  const nearBreak = reachFrac > 0.74;
  const tetherColor = nearBreak
    ? "#ef4444"
    : reachFrac > 0.48
      ? "#f59e0b"
      : "#c084fc";

  const dx = target.x - thrower.x;
  const dy = target.y - thrower.y;
  const dist = Math.max(Math.hypot(dx, dy), 1);
  const ux = dx / dist;
  const uy = dy / dist;
  const perpX = -uy;
  const perpY = ux;

  const throwerRimX = thrower.x + ux * thrower.radius;
  const throwerRimY = thrower.y + uy * thrower.radius;
  const targetRimX = target.x - ux * target.radius;
  const targetRimY = target.y - uy * target.radius;

  ctx.save();

  // 1. Outstretched gripping sumo arms latching onto the opponent's rim while winding up
  const armSkin = throwerStyle?.bodyLightColor ?? "#f2be98";
  const handSpread = 9;
  for (const side of [-1, 1]) {
    const startX = throwerRimX + perpX * handSpread * side;
    const startY = throwerRimY + perpY * handSpread * side;
    const endX = targetRimX + perpX * (handSpread * 0.72) * side;
    const endY = targetRimY + perpY * (handSpread * 0.72) * side;

    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(endX, endY);
    ctx.strokeStyle = "#5c3a21";
    ctx.lineWidth = 7.5;
    ctx.lineCap = "round";
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(endX, endY);
    ctx.strokeStyle = armSkin;
    ctx.lineWidth = 4.2;
    ctx.lineCap = "round";
    ctx.stroke();

    // Gripping hand on opponent's rim
    ctx.beginPath();
    ctx.arc(endX, endY, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = armSkin;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = "#5c3a21";
    ctx.stroke();
  }

  // Reach tension line between rims (warns when opponent is close to slipping out of reach)
  ctx.beginPath();
  ctx.moveTo(throwerRimX, throwerRimY);
  ctx.lineTo(targetRimX, targetRimY);
  ctx.strokeStyle = tetherColor;
  ctx.lineWidth = nearBreak ? 3.2 : 2.2;
  ctx.setLineDash(nearBreak ? [4, 3] : [5, 4]);
  ctx.stroke();
  ctx.setLineDash([]);

  // 2. Lever-arm line from target center to clamped anchor point
  if (Math.hypot(preview.clampedAnchor.x, preview.clampedAnchor.y) > 3) {
    ctx.beginPath();
    ctx.moveTo(target.x, target.y);
    ctx.lineTo(anchorX, anchorY);
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.75)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Anchor dot on opponent
  ctx.beginPath();
  ctx.arc(anchorX, anchorY, 6, 0, Math.PI * 2);
  ctx.fillStyle = "#faf5ff";
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = primaryColor;
  ctx.stroke();

  if (belowMin) {
    ctx.restore();
    return;
  }

  const pullLen = Math.hypot(preview.clampedPull.x, preview.clampedPull.y);
  if (pullLen > 1) {
    const dirX = preview.clampedPull.x / pullLen;
    const dirY = preview.clampedPull.y / pullLen;
    const arrowPerpX = -dirY;
    const arrowPerpY = dirX;

    // 3. Smaller opposite recoil preview arrow on the thrower
    const recoilLen = Math.max(14, pullLen * config.throwRecoilFraction);
    const recoilStartX = thrower.x;
    const recoilStartY = thrower.y;
    const recoilTipX = recoilStartX - dirX * recoilLen;
    const recoilTipY = recoilStartY - dirY * recoilLen;
    const rHeadLen = Math.min(12, 7 + preview.strength * 5);
    const recoilShaftEndX = recoilTipX + dirX * (rHeadLen * 0.65);
    const recoilShaftEndY = recoilTipY + dirY * (rHeadLen * 0.65);

    ctx.beginPath();
    ctx.moveTo(recoilStartX, recoilStartY);
    ctx.lineTo(recoilShaftEndX, recoilShaftEndY);
    ctx.strokeStyle = isReady
      ? "rgba(233, 213, 255, 0.78)"
      : "rgba(233, 213, 255, 0.35)";
    ctx.lineWidth = 3.2;
    ctx.setLineDash([5, 4]);
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath();
    ctx.moveTo(recoilTipX, recoilTipY);
    ctx.lineTo(
      recoilTipX + dirX * rHeadLen + arrowPerpX * (rHeadLen * 0.52),
      recoilTipY + dirY * rHeadLen + arrowPerpY * (rHeadLen * 0.52),
    );
    ctx.lineTo(
      recoilTipX + dirX * rHeadLen - arrowPerpX * (rHeadLen * 0.52),
      recoilTipY + dirY * rHeadLen - arrowPerpY * (rHeadLen * 0.52),
    );
    ctx.closePath();
    ctx.fillStyle = isReady
      ? "rgba(216, 180, 254, 0.85)"
      : "rgba(216, 180, 254, 0.35)";
    ctx.fill();

    // 4. Primary throw force arrow on the opponent (with diegetic stamina cutoff & cooldown fill)
    const headLen = Math.min(20, 10 + preview.strength * 10);
    const shaftLen = Math.max(0, pullLen - headLen * 0.65);
    const shaftEndX = anchorX + dirX * shaftLen;
    const shaftEndY = anchorY + dirY * shaftLen;
    const onCooldown = preview.reason === "cooldown";
    const lackStamina = preview.reason === "insufficient_stamina";

    // Outer dark halo for contrast against sandy clay
    ctx.beginPath();
    ctx.moveTo(anchorX, anchorY);
    ctx.lineTo(shaftEndX, shaftEndY);
    ctx.strokeStyle = isReady ? "rgba(22, 8, 36, 0.55)" : "rgba(22, 8, 36, 0.32)";
    ctx.lineWidth = 9;
    ctx.lineCap = "round";
    ctx.stroke();

    if (lackStamina) {
      const affordLen = Math.min(
        shaftLen,
        computeAffordablePullLength(
          thrower.stamina,
          config.minThrowStaminaCost,
          config.throwStaminaCost,
          config,
        ),
      );
      const cutX = anchorX + dirX * affordLen;
      const cutY = anchorY + dirY * affordLen;

      if (affordLen > 2) {
        ctx.beginPath();
        ctx.moveTo(anchorX, anchorY);
        ctx.lineTo(cutX, cutY);
        ctx.strokeStyle = "rgba(192, 132, 252, 0.85)";
        ctx.lineWidth = 5.4;
        ctx.lineCap = "round";
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.moveTo(cutX, cutY);
      ctx.lineTo(shaftEndX, shaftEndY);
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = "rgba(239, 68, 68, 0.88)";
      ctx.lineWidth = 4.8;
      ctx.lineCap = "round";
      ctx.stroke();
      ctx.setLineDash([]);

      if (affordLen > 2 && affordLen < shaftLen - 2) {
        ctx.beginPath();
        ctx.moveTo(cutX + arrowPerpX * 7, cutY + arrowPerpY * 7);
        ctx.lineTo(cutX - arrowPerpX * 7, cutY - arrowPerpY * 7);
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2.4;
        ctx.lineCap = "round";
        ctx.stroke();
      }
    } else if (onCooldown && config.throwCooldownSeconds > 0) {
      const readyFrac = Math.min(
        1,
        Math.max(0, 1 - thrower.throwCooldown / config.throwCooldownSeconds),
      );
      const fillEndX = anchorX + dirX * (shaftLen * readyFrac);
      const fillEndY = anchorY + dirY * (shaftLen * readyFrac);

      ctx.beginPath();
      ctx.moveTo(anchorX, anchorY);
      ctx.lineTo(shaftEndX, shaftEndY);
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = "rgba(192, 132, 252, 0.36)";
      ctx.lineWidth = 5;
      ctx.lineCap = "round";
      ctx.stroke();
      ctx.setLineDash([]);

      if (readyFrac > 0.04) {
        ctx.beginPath();
        ctx.moveTo(anchorX, anchorY);
        ctx.lineTo(fillEndX, fillEndY);
        ctx.strokeStyle = "rgba(192, 132, 252, 0.9)";
        ctx.lineWidth = 5.4;
        ctx.lineCap = "round";
        ctx.stroke();
      }
    } else {
      // Violet/magenta throw shaft
      ctx.beginPath();
      ctx.moveTo(anchorX, anchorY);
      ctx.lineTo(shaftEndX, shaftEndY);
      ctx.strokeStyle = primaryColor;
      ctx.lineWidth = 5.4;
      ctx.lineCap = "round";
      ctx.stroke();
    }

    // Arrowhead
    const headHalfW = headLen * 0.58;
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(
      tipX - dirX * headLen + arrowPerpX * headHalfW,
      tipY - dirY * headLen + arrowPerpY * headHalfW,
    );
    ctx.lineTo(
      tipX - dirX * headLen - arrowPerpX * headHalfW,
      tipY - dirY * headLen - arrowPerpY * headHalfW,
    );
    ctx.closePath();
    ctx.fillStyle = isReady
      ? primaryColor
      : onCooldown
        ? "rgba(192, 132, 252, 0.45)"
        : "rgba(239, 68, 68, 0.65)";
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = "rgba(22, 8, 36, 0.6)";
    ctx.stroke();

    // Curved spin indicator hugging the opponent when pulling off-center
    if (preview.leverFraction >= 0.08 && Math.abs(preview.targetDeltaAngularVelocity) > 0.25) {
      const spinSign = Math.sign(preview.targetDeltaAngularVelocity);
      const spinRadius = target.radius + 11;
      const sweep = (0.35 + preview.leverFraction * preview.strength * 1.15) * spinSign;
      const baseAngle = Math.atan2(preview.clampedAnchor.y, preview.clampedAnchor.x);
      const endAngle = baseAngle + sweep;

      ctx.beginPath();
      ctx.arc(target.x, target.y, spinRadius, baseAngle, endAngle, spinSign < 0);
      ctx.strokeStyle = isReady ? "#f0abfc" : "rgba(240, 171, 252, 0.42)";
      ctx.lineWidth = 3.5;
      ctx.lineCap = "round";
      ctx.stroke();

      const ex = target.x + Math.cos(endAngle) * spinRadius;
      const ey = target.y + Math.sin(endAngle) * spinRadius;
      const tangX = -Math.sin(endAngle) * spinSign;
      const tangY = Math.cos(endAngle) * spinSign;
      const radX = Math.cos(endAngle);
      const radY = Math.sin(endAngle);
      const sHead = 7;

      ctx.beginPath();
      ctx.moveTo(ex + tangX * 2, ey + tangY * 2);
      ctx.lineTo(ex - tangX * sHead + radX * 4, ey - tangY * sHead + radY * 4);
      ctx.lineTo(ex - tangX * sHead - radX * 4, ey - tangY * sHead - radY * 4);
      ctx.closePath();
      ctx.fillStyle = isReady ? "#f0abfc" : "rgba(240, 171, 252, 0.42)";
      ctx.fill();
    }
  }

  ctx.restore();
}

function drawDustParticles(
  ctx: CanvasRenderingContext2D,
  particles: readonly FxParticle[],
): void {
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    if (p.kind !== "dust") continue;
    const t = Math.min(p.age / p.maxAge, 1);
    const alpha = (1 - t) * (1 - t) * 0.58;
    if (alpha <= 0.01) continue;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
    ctx.fillStyle = p.color;
    ctx.fill();
    ctx.restore();
  }
}

function drawSparkParticles(
  ctx: CanvasRenderingContext2D,
  particles: readonly FxParticle[],
): void {
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    if (p.kind !== "spark") continue;
    const t = Math.min(p.age / p.maxAge, 1);
    const alpha = (1 - t) * 0.95;
    if (alpha <= 0.01) continue;

    const speed = Math.hypot(p.vx, p.vy);
    const streakLen = Math.min(14, 3 + speed * 0.04);
    const dirX = speed > 1 ? p.vx / speed : 1;
    const dirY = speed > 1 ? p.vy / speed : 0;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(p.x - dirX * streakLen, p.y - dirY * streakLen);
    ctx.lineTo(p.x + dirX * 2, p.y + dirY * 2);
    ctx.strokeStyle = p.color;
    ctx.lineWidth = Math.max(1.2, p.radius * (1 - t * 0.45));
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.restore();
  }
}

function drawShockwaves(
  ctx: CanvasRenderingContext2D,
  waves: readonly FxShockwave[],
): void {
  for (let i = 0; i < waves.length; i++) {
    const w = waves[i];
    const t = Math.min(w.age / w.maxAge, 1);
    const eased = 1 - (1 - t) * (1 - t);
    const alpha = (1 - t) * 0.8;
    if (alpha <= 0.01) continue;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(w.x, w.y, 7 + eased * w.maxRadius, 0, Math.PI * 2);
    ctx.strokeStyle = w.color;
    ctx.lineWidth = Math.max(1, (1 - t) * w.lineWidth);
    ctx.stroke();
    ctx.restore();
  }
}

function drawMotionTrails(
  ctx: CanvasRenderingContext2D,
  trails: readonly FxTrail[],
): void {
  for (let i = 0; i < trails.length; i++) {
    const tr = trails[i];
    const t = Math.min(tr.age / tr.maxAge, 1);
    const alpha = (1 - t) * (1 - t) * 0.55;
    if (alpha <= 0.01) continue;

    ctx.save();
    ctx.globalAlpha = alpha;
    if (tr.kind === "dash") {
      ctx.beginPath();
      ctx.arc(tr.x, tr.y, tr.radius * (1 - t * 0.16), 0, Math.PI * 2);
      ctx.strokeStyle = tr.color;
      ctx.lineWidth = Math.max(1.2, (1 - t) * 4.5);
      ctx.stroke();
    } else {
      const startA = tr.angle - tr.sweep * tr.spinSign;
      ctx.beginPath();
      ctx.arc(tr.x, tr.y, tr.radius, startA, tr.angle, tr.spinSign < 0);
      ctx.strokeStyle = tr.color;
      ctx.lineWidth = Math.max(1.4, (1 - t) * 4.2);
      ctx.lineCap = "round";
      ctx.stroke();
    }
    ctx.restore();
  }
}

export function renderWorld(
  ctx: CanvasRenderingContext2D,
  world: WorldState,
  transform: ArenaTransform,
  options: RenderOptions,
): void {
  ctx.save();
  ctx.setTransform(transform.dpr, 0, 0, transform.dpr, 0, 0);
  ctx.fillStyle = ARENA_FLOOR_COLOR;
  ctx.fillRect(0, 0, transform.cssWidth, transform.cssHeight);

  // Move origin to ring center (plus subtle reduced-motion-safe screen shake) and scale
  const shakeX = options.fx ? options.fx.shakeX : 0;
  const shakeY = options.fx ? options.fx.shakeY : 0;
  ctx.translate(
    transform.centerX + shakeX * transform.scale,
    transform.centerY + shakeY * transform.scale,
  );
  ctx.scale(transform.scale, transform.scale);

  drawDohyoCached(ctx, world.config.ringRadius, transform.scale * transform.dpr);

  // Ground clay dust puffs and dash/spin motion trails underneath wrestlers
  if (options.fx) {
    if (options.fx.particles.length > 0) {
      drawDustParticles(ctx, options.fx.particles);
    }
    if (options.fx.trails.length > 0) {
      drawMotionTrails(ctx, options.fx.trails);
    }
  }

  // Draw throw-ready reach halos underneath targets when player can throw
  const player = world.bodies.find((b) => b.id === options.playerId);
  if (
    player &&
    options.throwableTargetIds &&
    options.throwableTargetIds.length > 0 &&
    options.aim?.kind !== "throw"
  ) {
    for (let i = 0; i < options.throwableTargetIds.length; i++) {
      const target = world.bodies.find(
        (b) => b.id === options.throwableTargetIds![i],
      );
      if (target) {
        drawThrowReachIndicator(ctx, player, target);
      }
    }
  }

  // Draw all bodies (with airborne lift & expanded shadow when thrown)
  for (let i = 0; i < world.bodies.length; i++) {
    const body = world.bodies[i];
    const liftFrac = computeAirLift(body, world.config.throwAirDuration);
    if (body.kind === "wrestler") {
      drawWrestlerBody(
        ctx,
        body,
        body.id === options.playerId,
        options.bodyStyles?.[body.id],
        liftFrac,
      );
    } else if (body.kind === "barrel") {
      drawBarrelBody(ctx, body, liftFrac);
    } else if (body.kind === "post") {
      drawTeppoPost(ctx, body);
    } else {
      drawDummyBody(ctx, body, liftFrac);
    }
  }

  // Draw body labels + ultra-slim stamina bar neatly beneath the player's name
  ctx.font = "700 11px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillStyle = "rgba(42, 24, 12, 0.85)";
  for (let i = 0; i < world.bodies.length; i++) {
    const body = world.bodies[i];
    const label =
      options.bodyLabels?.[body.id] ??
      (body.id === options.playerId
        ? "YOU"
        : body.kind === "wrestler"
          ? "CPU"
          : body.kind === "barrel"
            ? "BARREL"
            : body.kind === "post"
              ? "TEPPO"
              : "DUMMY");
    ctx.fillText(label, body.x, body.y + body.radius + 14);
  }

  if (player) {
    const isThrowPreview =
      options.aim?.kind === "throw" && options.aim.throwerId === player.id;
    const previewCost =
      options.aim &&
      ((options.aim.kind === "dash" && options.aim.bodyId === player.id) ||
        isThrowPreview)
        ? options.aim.preview.staminaCost
        : 0;
    drawStaminaBar(ctx, player, world.config, previewCost, isThrowPreview);
  }

  // Collision shockwaves, impact flashes, and bright sparks
  if (options.fx) {
    if (options.fx.shockwaves.length > 0) {
      drawShockwaves(ctx, options.fx.shockwaves);
    }
    if (options.fx.particles.length > 0) {
      drawSparkParticles(ctx, options.fx.particles);
    }
  }
  if (options.impacts.length > 0) {
    drawImpacts(ctx, options.impacts);
  }

  // Live direct-pull aiming overlay (dash on self, or throw + recoil on nearby opponent)
  const aim = options.aim;
  if (aim) {
    if (aim.kind === "dash") {
      const aimBody = world.bodies.find((b) => b.id === aim.bodyId);
      if (aimBody) {
        drawAimOverlay(ctx, aimBody, aim.preview, world.config);
      }
    } else {
      const thrower = world.bodies.find((b) => b.id === aim.throwerId);
      const target = world.bodies.find((b) => b.id === aim.targetId);
      if (thrower && target) {
        drawThrowAimOverlay(
          ctx,
          thrower,
          target,
          aim.preview,
          world.config,
          options.bodyStyles?.[thrower.id],
        );
      }
    }
  }

  ctx.restore();
}
