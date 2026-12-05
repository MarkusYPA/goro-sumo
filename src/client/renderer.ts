import { ARENA_SIZE } from "../shared/constants";
import type { TopknotId } from "../shared/customization";
import {
  createBody,
  getGrabAnchorWorld,
  type Body,
  type CollisionEvent,
  type GrabJoint,
  type PullResult,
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

export interface AimOverlay {
  bodyId: string;
  preview: PullResult;
}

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
  grabbableTargetId?: string | null;
  bodyLabels?: Readonly<Record<string, string>>;
  bodyStyles?: Readonly<Record<string, WrestlerStyle>>;
}

export function computeArenaTransform(
  cssWidth: number,
  cssHeight: number,
  dpr: number = 1,
): ArenaTransform {
  const safeW = Math.max(cssWidth, 1);
  const safeH = Math.max(cssHeight, 1);
  const scale = Math.min(safeW, safeH) / ARENA_SIZE;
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

  return computeArenaTransform(cssWidth, cssHeight, dpr);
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

function drawStaminaRing(
  ctx: CanvasRenderingContext2D,
  body: Body,
  minStaminaCost: number,
  maxStaminaCost: number,
  cooldownDuration: number,
  previewCost: number = 0,
): void {
  const ringR = body.radius + 9;
  const startAngle = -Math.PI / 2;
  const onCooldown = body.dashCooldown > 0;
  const requiredCost = previewCost > 0 ? previewCost : minStaminaCost;
  const canDash = !onCooldown && !body.outOfRing && body.stamina + 1e-6 >= requiredCost;

  ctx.save();
  ctx.translate(body.x, body.y);

  // Track background
  ctx.beginPath();
  ctx.arc(0, 0, ringR, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(24, 16, 10, 0.35)";
  ctx.lineWidth = 4.5;
  ctx.stroke();

  // Stamina fill arc
  if (body.stamina > 0.01) {
    ctx.beginPath();
    ctx.arc(0, 0, ringR, startAngle, startAngle + Math.PI * 2 * body.stamina);
    ctx.strokeStyle = canDash
      ? "#34d399"
      : onCooldown
        ? "#f59e0b"
        : "#f87171";
    ctx.lineWidth = 4.5;
    ctx.lineCap = "round";
    ctx.stroke();
  }

  // Live stamina spend preview slice while aiming a pull
  if (previewCost > 0 && !body.outOfRing) {
    const endFrac = Math.max(body.stamina, previewCost);
    const startFrac = Math.max(0, body.stamina - previewCost);
    const affordable = body.stamina + 1e-6 >= previewCost;
    ctx.beginPath();
    ctx.arc(
      0,
      0,
      ringR,
      startAngle + Math.PI * 2 * (affordable ? startFrac : 0),
      startAngle + Math.PI * 2 * (affordable ? body.stamina : Math.min(endFrac, 1)),
    );
    ctx.strokeStyle = affordable
      ? "rgba(251, 191, 36, 0.92)"
      : "rgba(239, 68, 68, 0.85)";
    ctx.lineWidth = 4.8;
    ctx.lineCap = "butt";
    ctx.stroke();
  }

  // Min-dash & full-dash threshold tick marks
  for (const [cost, alpha] of [
    [minStaminaCost, 0.78],
    [maxStaminaCost, 0.45],
  ] as const) {
    const thresholdAngle = startAngle + Math.PI * 2 * cost;
    ctx.beginPath();
    ctx.moveTo(
      Math.cos(thresholdAngle) * (ringR - 3.5),
      Math.sin(thresholdAngle) * (ringR - 3.5),
    );
    ctx.lineTo(
      Math.cos(thresholdAngle) * (ringR + 3.5),
      Math.sin(thresholdAngle) * (ringR + 3.5),
    );
    ctx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // Cooldown sweep indicator inside track
  if (onCooldown && cooldownDuration > 0) {
    const cdFrac = Math.min(body.dashCooldown / cooldownDuration, 1);
    ctx.beginPath();
    ctx.arc(0, 0, ringR - 4.5, startAngle, startAngle + Math.PI * 2 * cdFrac);
    ctx.strokeStyle = "rgba(251, 191, 36, 0.85)";
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  ctx.restore();
}

function drawWrestlerBody(
  ctx: CanvasRenderingContext2D,
  body: Body,
  isPlayer: boolean,
  style?: WrestlerStyle,
): void {
  const r = body.radius;

  ctx.save();
  ctx.translate(body.x, body.y);
  if (body.outOfRing) {
    ctx.globalAlpha = 0.65;
  }

  // Ground shadow (unrotated so light stays top-down)
  ctx.beginPath();
  ctx.arc(0, 5, r, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
  ctx.fill();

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

function drawBarrelBody(ctx: CanvasRenderingContext2D, body: Body): void {
  const r = body.radius;

  ctx.save();
  ctx.translate(body.x, body.y);
  if (body.outOfRing) {
    ctx.globalAlpha = 0.6;
  }

  // Heavy grounded drop shadow
  ctx.beginPath();
  ctx.arc(0, 6, r, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(0, 0, 0, 0.34)";
  ctx.fill();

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

  // Braided rope collar around rim (grabbable!)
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

function drawDummyBody(ctx: CanvasRenderingContext2D, body: Body): void {
  const r = body.radius;

  ctx.save();
  ctx.translate(body.x, body.y);
  if (body.outOfRing) {
    ctx.globalAlpha = 0.6;
  }

  // Shadow
  ctx.beginPath();
  ctx.arc(0, 5, r, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(0, 0, 0, 0.24)";
  ctx.fill();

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
): void {
  const anchorX = body.x + preview.clampedAnchor.x;
  const anchorY = body.y + preview.clampedAnchor.y;
  const tipX = anchorX + preview.clampedPull.x;
  const tipY = anchorY + preview.clampedPull.y;

  const isReady = preview.applied;
  const belowMin = preview.reason === "below_threshold";

  // Color shifts from amber to fiery red as pull strength increases; muted when blocked
  const primaryColor = isReady
    ? preview.strength > 0.78
      ? "#ef4444"
      : preview.strength > 0.42
        ? "#f97316"
        : "#fbbf24"
    : "rgba(248, 113, 113, 0.55)";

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
    const headLen = Math.min(18, 9 + preview.strength * 10);
    const shaftEndX = tipX - dirX * (headLen * 0.65);
    const shaftEndY = tipY - dirY * (headLen * 0.65);

    // Outer dark halo for high contrast on bright sand
    ctx.beginPath();
    ctx.moveTo(anchorX, anchorY);
    ctx.lineTo(shaftEndX, shaftEndY);
    ctx.strokeStyle = "rgba(20, 12, 6, 0.45)";
    ctx.lineWidth = 8.5;
    ctx.lineCap = "round";
    ctx.stroke();

    // Force shaft
    ctx.beginPath();
    ctx.moveTo(anchorX, anchorY);
    ctx.lineTo(shaftEndX, shaftEndY);
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.stroke();

    // Arrowhead
    const perpX = -dirY;
    const perpY = dirX;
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
    ctx.fillStyle = primaryColor;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "rgba(20, 12, 6, 0.55)";
    ctx.stroke();

    // Curved spin indicator around the wrestler when pulling off-center
    if (preview.leverFraction >= 0.08 && Math.abs(preview.deltaAngularVelocity) > 0.25) {
      const spinSign = Math.sign(preview.deltaAngularVelocity); // +1 = CW, -1 = CCW
      const spinRadius = body.radius + 17;
      const sweep = (0.35 + preview.leverFraction * preview.strength * 1.15) * spinSign;
      const baseAngle = Math.atan2(preview.clampedAnchor.y, preview.clampedAnchor.x);
      const endAngle = baseAngle + sweep;

      ctx.beginPath();
      ctx.arc(body.x, body.y, spinRadius, baseAngle, endAngle, spinSign < 0);
      ctx.strokeStyle = isReady ? "#38bdf8" : "rgba(56, 189, 248, 0.45)";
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
      ctx.fillStyle = isReady ? "#38bdf8" : "rgba(56, 189, 248, 0.45)";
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

function drawReachIndicator(
  ctx: CanvasRenderingContext2D,
  player: Body,
  target: Body,
): void {
  const angleToPlayer = Math.atan2(player.y - target.y, player.x - target.x);
  ctx.save();
  ctx.translate(target.x, target.y);
  ctx.beginPath();
  ctx.arc(0, 0, target.radius + 7, angleToPlayer - 0.65, angleToPlayer + 0.65);
  ctx.strokeStyle = "rgba(52, 211, 153, 0.85)";
  ctx.lineWidth = 3.5;
  ctx.setLineDash([6, 5]);
  ctx.lineCap = "round";
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

function drawGrabJoint(
  ctx: CanvasRenderingContext2D,
  world: WorldState,
  grab: GrabJoint,
): void {
  const grabber = world.bodies.find((b) => b.id === grab.grabberId);
  const target = world.bodies.find((b) => b.id === grab.targetId);
  if (!grabber || !target) return;

  const aRim = getGrabAnchorWorld(grabber, grab.grabberLocalAngle, 0);
  const bRim = getGrabAnchorWorld(target, grab.targetLocalAngle, 0);
  const remainingFrac = Math.max(0, 1 - grab.elapsed / Math.max(grab.maxDuration, 0.01));
  const stressFrac = Math.min(grab.tension / Math.max(world.config.grabBreakForce, 1), 1);
  const isWarning = remainingFrac < 0.28 || stressFrac > 0.72;

  const tetherColor = isWarning
    ? "#ef4444"
    : stressFrac > 0.45
      ? "#f97316"
      : "#fbbf24";

  const dx = bRim.x - aRim.x;
  const dy = bRim.y - aRim.y;
  const len = Math.max(Math.hypot(dx, dy), 1);
  const perpX = -dy / len;
  const perpY = dx / len;
  const handSpread = 9;

  ctx.save();

  // Two outstretched sumo arms from grabber rim to target mawashi rim
  for (const side of [-1, 1]) {
    const startX = aRim.x + perpX * handSpread * side;
    const startY = aRim.y + perpY * handSpread * side;
    const endX = bRim.x + perpX * (handSpread * 0.75) * side;
    const endY = bRim.y + perpY * (handSpread * 0.75) * side;

    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(endX, endY);
    ctx.strokeStyle = "#5c3a21";
    ctx.lineWidth = 8;
    ctx.lineCap = "round";
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(endX, endY);
    ctx.strokeStyle = "#f2be98";
    ctx.lineWidth = 4.5;
    ctx.lineCap = "round";
    ctx.stroke();

    // Gripping hands latched on target rim
    ctx.beginPath();
    ctx.arc(endX, endY, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = "#f6c9a7";
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = "#5c3a21";
    ctx.stroke();
  }

  // Central taut belt-tether line
  ctx.beginPath();
  ctx.moveTo(aRim.x, aRim.y);
  ctx.lineTo(bRim.x, bRim.y);
  ctx.strokeStyle = tetherColor;
  ctx.lineWidth = 2.5 + stressFrac * 2;
  ctx.setLineDash(isWarning ? [4, 3] : []);
  ctx.stroke();
  ctx.setLineDash([]);

  // Grip timer arc centered at the grip midpoint
  const midX = (aRim.x + bRim.x) / 2;
  const midY = (aRim.y + bRim.y) / 2;
  const timerR = 13;
  const startA = -Math.PI / 2;

  ctx.beginPath();
  ctx.arc(midX, midY, timerR, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(20, 11, 5, 0.72)";
  ctx.fill();

  ctx.beginPath();
  ctx.arc(midX, midY, timerR - 2, startA, startA + Math.PI * 2 * remainingFrac);
  ctx.strokeStyle = tetherColor;
  ctx.lineWidth = 3.2;
  ctx.lineCap = "round";
  ctx.stroke();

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
  ctx.clearRect(0, 0, transform.cssWidth, transform.cssHeight);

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

  // Draw stamina ring underneath player body
  const player = world.bodies.find((b) => b.id === options.playerId);
  if (player) {
    const previewCost =
      options.aim && options.aim.bodyId === player.id
        ? options.aim.preview.staminaCost
        : 0;
    drawStaminaRing(
      ctx,
      player,
      world.config.minDashStaminaCost,
      world.config.dashStaminaCost,
      world.config.dashCooldownSeconds,
      previewCost,
    );

    if (options.grabbableTargetId && world.grabs.every((g) => g.grabberId !== player.id)) {
      const target = world.bodies.find((b) => b.id === options.grabbableTargetId);
      if (target) {
        drawReachIndicator(ctx, player, target);
      }
    }
  }

  // Draw all bodies
  for (let i = 0; i < world.bodies.length; i++) {
    const body = world.bodies[i];
    if (body.kind === "wrestler") {
      drawWrestlerBody(
        ctx,
        body,
        body.id === options.playerId,
        options.bodyStyles?.[body.id],
      );
    } else if (body.kind === "barrel") {
      drawBarrelBody(ctx, body);
    } else if (body.kind === "post") {
      drawTeppoPost(ctx, body);
    } else {
      drawDummyBody(ctx, body);
    }
  }

  // Draw active grab joints (arms, hands, tension tether, grip timer)
  for (let i = 0; i < world.grabs.length; i++) {
    drawGrabJoint(ctx, world, world.grabs[i]);
  }

  // Draw body labels
  ctx.font = "700 11px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillStyle = "rgba(42, 24, 12, 0.82)";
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
    ctx.fillText(label, body.x, body.y + body.radius + 20);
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

  // Live direct-pull aiming overlay
  if (options.aim) {
    const aimBody = world.bodies.find((b) => b.id === options.aim?.bodyId);
    if (aimBody) {
      drawAimOverlay(ctx, aimBody, options.aim.preview);
    }
  }

  ctx.restore();
}
