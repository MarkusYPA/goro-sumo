import { ARENA_SIZE } from "../shared/constants";

export interface DohyoLayoutMetrics {
  /** Total circular bales around the ring (16 inner ring + 4 tokudawara). */
  ringBaleCount: number;
  /** Cardinal angles (radians) of the four protruding tokudawara bales. */
  tokudawaraAngles: readonly number[];
  /** Number of oblique 45-degree corner bales around the square mound. */
  obliqueCornerBaleCount: number;
  /** Number of straight edge bales per side of the square mound. */
  edgeBalesPerSide: number;
  /** Number of single climbing stairs placed on the four sides of the dohyo. */
  stairCount: number;
}

export const DOHYO_LAYOUT: Readonly<DohyoLayoutMetrics> = Object.freeze({
  ringBaleCount: 20,
  tokudawaraAngles: Object.freeze([0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2]),
  obliqueCornerBaleCount: 4,
  edgeBalesPerSide: 8,
  stairCount: 4,
});

const CARDINAL_INDICES = new Set([0, 5, 10, 15]);

const WOOD_FLOOR_COLOR = "#5c3b22";
const MAT_TOP_HALF = 266;
const MAT_SLOPE_HALF = 276;
const OUTER_BALE_LINE = 259;
const CORNER_CHAMFER = 35;

/**
 * Draw a rounded rectangle path cleanly across all Canvas2D implementations.
 */
function addRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Draw a single detailed straight woven rice-straw bale (tawara) centered at (cx, cy),
 * oriented along `angle` radians.
 */
function drawStraightStrawBale(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  length: number,
  thickness: number,
  angle: number,
  tieCount: number = 3,
): void {
  const halfLen = length / 2;
  const halfThick = thickness / 2;
  const endR = Math.min(halfThick * 0.85, halfLen * 0.45);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);

  // Ground contact shadow
  ctx.save();
  ctx.translate(1.2, 2.2);
  addRoundedRectPath(ctx, -halfLen, -halfThick, length, thickness, endR);
  ctx.fillStyle = "rgba(38, 21, 8, 0.32)";
  ctx.fill();
  ctx.restore();

  // Cylindrical woven straw gradient across thickness
  const grad = ctx.createLinearGradient(0, -halfThick, 0, halfThick);
  grad.addColorStop(0, "#9b6d24");
  grad.addColorStop(0.28, "#e9cc7c");
  grad.addColorStop(0.55, "#d29f42");
  grad.addColorStop(0.85, "#a67427");
  grad.addColorStop(1, "#7c5218");

  addRoundedRectPath(ctx, -halfLen, -halfThick, length, thickness, endR);
  ctx.fillStyle = grad;
  ctx.fill();

  // Longitudinal rice-straw fiber strands inside bale
  ctx.save();
  ctx.clip();
  ctx.lineWidth = 0.85;
  ctx.strokeStyle = "rgba(116, 74, 18, 0.34)";
  for (const offsetFrac of [-0.55, -0.18, 0.2, 0.56]) {
    const y = offsetFrac * halfThick;
    ctx.beginPath();
    ctx.moveTo(-halfLen + 2, y);
    ctx.lineTo(halfLen - 2, y);
    ctx.stroke();
  }

  // Sunlit straw highlight ridge
  ctx.strokeStyle = "rgba(255, 245, 205, 0.42)";
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(-halfLen + 3, -halfThick * 0.32);
  ctx.lineTo(halfLen - 3, -halfThick * 0.32);
  ctx.stroke();

  // Dark cinched end seams
  ctx.fillStyle = "rgba(68, 40, 12, 0.35)";
  ctx.fillRect(-halfLen, -halfThick, 2.2, thickness);
  ctx.fillRect(halfLen - 2.2, -halfThick, 2.2, thickness);
  ctx.restore();

  // Crisp bale outline
  addRoundedRectPath(ctx, -halfLen, -halfThick, length, thickness, endR);
  ctx.strokeStyle = "#6c4614";
  ctx.lineWidth = 1.25;
  ctx.stroke();

  // Braided hemp binding ropes (nawa) wrapping around the bale
  for (let i = 0; i < tieCount; i++) {
    const frac = (i + 1) / (tieCount + 1);
    const x = -halfLen + length * frac;

    ctx.beginPath();
    ctx.moveTo(x - 0.8, -halfThick - 0.4);
    ctx.lineTo(x + 0.8, halfThick + 0.4);
    ctx.strokeStyle = "#4d2f0c";
    ctx.lineWidth = 2.6;
    ctx.lineCap = "round";
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x - 0.5, -halfThick + 0.3);
    ctx.lineTo(x + 0.5, halfThick - 0.3);
    ctx.strokeStyle = "#8a5a1e";
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Draw a single curved rice-straw bale along a circular arc of radius `r`.
 * Used for the 16 ring bales (shobu-dawara) and 4 cardinal tokudawara.
 */
function drawCurvedStrawBale(
  ctx: CanvasRenderingContext2D,
  r: number,
  startAngle: number,
  endAngle: number,
  thickness: number,
  isTokudawara: boolean,
): void {
  const gap = 0.011;
  const a0 = startAngle + gap;
  const a1 = endAngle - gap;
  const rInner = r - thickness / 2;
  const rOuter = r + thickness / 2;

  ctx.save();

  // Subtle drop shadow onto clay sand
  ctx.save();
  ctx.translate(1.3, 2.1);
  ctx.beginPath();
  ctx.arc(0, 0, r, a0, a1);
  ctx.strokeStyle = "rgba(38, 21, 8, 0.3)";
  ctx.lineWidth = thickness + 1;
  ctx.lineCap = "round";
  ctx.stroke();
  ctx.restore();

  // Outer darker shaded base
  ctx.beginPath();
  ctx.arc(0, 0, r, a0, a1);
  ctx.strokeStyle = "#7a5016";
  ctx.lineWidth = thickness + 1.6;
  ctx.lineCap = "round";
  ctx.stroke();

  // Mid golden straw body
  ctx.beginPath();
  ctx.arc(0, 0, r, a0, a1);
  ctx.strokeStyle = isTokudawara ? "#d9a745" : "#cfa042";
  ctx.lineWidth = thickness - 0.8;
  ctx.lineCap = "round";
  ctx.stroke();

  // Upper sunlit straw ridge
  ctx.beginPath();
  ctx.arc(0, 0, r - thickness * 0.14, a0 + 0.008, a1 - 0.008);
  ctx.strokeStyle = isTokudawara ? "#f3da91" : "#ebd082";
  ctx.lineWidth = thickness * 0.36;
  ctx.lineCap = "round";
  ctx.stroke();

  // Fine concentric straw fiber lines along the curved bale
  ctx.lineCap = "butt";
  ctx.strokeStyle = "rgba(116, 74, 18, 0.34)";
  ctx.lineWidth = 0.85;
  for (const offset of [-0.28, 0.04, 0.32]) {
    ctx.beginPath();
    ctx.arc(0, 0, r + thickness * offset, a0 + 0.004, a1 - 0.004);
    ctx.stroke();
  }

  // Braided hemp binding ropes wrapping radially across the bale
  const tieCount = isTokudawara ? 4 : 3;
  for (let i = 0; i < tieCount; i++) {
    const frac = (i + 1) / (tieCount + 1);
    const a = a0 + (a1 - a0) * frac;
    const cosA = Math.cos(a);
    const sinA = Math.sin(a);

    ctx.beginPath();
    ctx.moveTo(cosA * (rInner - 0.4), sinA * (rInner - 0.4));
    ctx.lineTo(cosA * (rOuter + 0.4), sinA * (rOuter + 0.4));
    ctx.strokeStyle = "#4d2f0c";
    ctx.lineWidth = 2.7;
    ctx.lineCap = "round";
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cosA * (rInner + 0.6), sinA * (rInner + 0.6));
    ctx.lineTo(cosA * (rOuter - 0.6), sinA * (rOuter - 0.6));
    ctx.strokeStyle = "#916122";
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Draw the wooden dojo floor planks beneath the clay platform.
 */
function drawWoodFloor(ctx: CanvasRenderingContext2D): void {
  const half = ARENA_SIZE / 2;
  ctx.fillStyle = WOOD_FLOOR_COLOR;
  ctx.fillRect(-half, -half, ARENA_SIZE, ARENA_SIZE);

  // Alternating subtle plank tone bands
  const plankH = 38;
  for (let i = 0, y = -half; y < half; i++, y += plankH) {
    if (i % 2 === 0) {
      ctx.fillStyle = "rgba(255, 226, 185, 0.035)";
      ctx.fillRect(-half, y, ARENA_SIZE, plankH);
    }
    ctx.strokeStyle = "rgba(28, 15, 6, 0.28)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-half, y);
    ctx.lineTo(half, y);
    ctx.stroke();

    // Staggered vertical plank seams
    const seamX = -half + (((i * 173 + 95) % (ARENA_SIZE - 80)) + 40);
    ctx.beginPath();
    ctx.moveTo(seamX, y);
    ctx.lineTo(seamX, y + plankH);
    ctx.stroke();
  }
}

/**
 * Draw the 4 single climbing stairs (fumidawara steps) centered on the N, S, E, and W sides.
 */
function drawClimbingStairs(ctx: CanvasRenderingContext2D): void {
  const stairWidth = 54;
  const stairDepth = 15;
  const stairCenterDist = MAT_SLOPE_HALF + stairDepth / 2 - 1;

  for (const angle of DOHYO_LAYOUT.tokudawaraAngles) {
    ctx.save();
    ctx.rotate(angle);
    ctx.translate(stairCenterDist, 0);

    // Cast shadow onto the wooden dojo floor
    ctx.fillStyle = "rgba(24, 12, 5, 0.42)";
    addRoundedRectPath(
      ctx,
      -stairDepth / 2 + 2,
      -stairWidth / 2 + 2.5,
      stairDepth + 1.5,
      stairWidth + 1,
      4,
    );
    ctx.fill();

    // Packed earthen clay stair tread
    const treadGrad = ctx.createLinearGradient(-stairDepth / 2, 0, stairDepth / 2, 0);
    treadGrad.addColorStop(0, "#a87444");
    treadGrad.addColorStop(0.65, "#c5935f");
    treadGrad.addColorStop(1, "#9a6638");

    ctx.fillStyle = treadGrad;
    addRoundedRectPath(ctx, -stairDepth / 2, -stairWidth / 2, stairDepth, stairWidth, 3);
    ctx.fill();
    ctx.strokeStyle = "#623a1a";
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Front straw-bale step lip (fumidawara) helping wrestlers step up cleanly
    drawStraightStrawBale(
      ctx,
      stairDepth / 2 - 3.5,
      0,
      stairWidth - 2,
      7.5,
      Math.PI / 2,
      3,
    );

    // Side retaining straw nibs framing the stair edges
    for (const side of [-1, 1]) {
      drawStraightStrawBale(
        ctx,
        -1.5,
        side * (stairWidth / 2 - 2.5),
        stairDepth - 4,
        5.5,
        0,
        1,
      );
    }

    ctx.restore();
  }
}

/**
 * Draw the raised square clay mound with directional beveled slopes.
 */
function drawClayMound(ctx: CanvasRenderingContext2D): void {
  // Ground shadow beneath the raised mound
  ctx.fillStyle = "rgba(22, 11, 4, 0.42)";
  ctx.fillRect(
    -MAT_SLOPE_HALF + 4,
    -MAT_SLOPE_HALF + 6,
    MAT_SLOPE_HALF * 2,
    MAT_SLOPE_HALF * 2,
  );

  // Four beveled earthen slope trapezoids
  const s = MAT_SLOPE_HALF;
  const t = MAT_TOP_HALF;

  // North slope (lit)
  ctx.fillStyle = "#9c6b3d";
  ctx.beginPath();
  ctx.moveTo(-s, -s);
  ctx.lineTo(s, -s);
  ctx.lineTo(t, -t);
  ctx.lineTo(-t, -t);
  ctx.closePath();
  ctx.fill();

  // West slope (medium lit)
  ctx.fillStyle = "#8d5e33";
  ctx.beginPath();
  ctx.moveTo(-s, -s);
  ctx.lineTo(-t, -t);
  ctx.lineTo(-t, t);
  ctx.lineTo(-s, s);
  ctx.closePath();
  ctx.fill();

  // East slope (shaded)
  ctx.fillStyle = "#774d27";
  ctx.beginPath();
  ctx.moveTo(s, -s);
  ctx.lineTo(s, s);
  ctx.lineTo(t, t);
  ctx.lineTo(t, -t);
  ctx.closePath();
  ctx.fill();

  // South slope (deepest shadow)
  ctx.fillStyle = "#6a4320";
  ctx.beginPath();
  ctx.moveTo(-s, s);
  ctx.lineTo(-t, t);
  ctx.lineTo(t, t);
  ctx.lineTo(s, s);
  ctx.closePath();
  ctx.fill();

  // Crisp outer base border
  ctx.strokeStyle = "#4d2e14";
  ctx.lineWidth = 2.4;
  ctx.strokeRect(-s, -s, s * 2, s * 2);

  // Top clay surface of the square dohyo platform
  const topGrad = ctx.createRadialGradient(0, -18, 40, 0, 0, MAT_TOP_HALF * 1.35);
  topGrad.addColorStop(0, "#c89560");
  topGrad.addColorStop(0.7, "#b6824f");
  topGrad.addColorStop(1, "#a27040");
  ctx.fillStyle = topGrad;
  ctx.fillRect(-t, -t, t * 2, t * 2);

  // Subtle corner slope crease lines
  ctx.strokeStyle = "rgba(62, 34, 14, 0.35)";
  ctx.lineWidth = 1.4;
  for (const [sx, sy] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ]) {
    ctx.beginPath();
    ctx.moveTo(sx * s, sy * s);
    ctx.lineTo(sx * t, sy * t);
    ctx.stroke();
  }
}

/**
 * Draw the straight square edge tawara along all four sides plus 4 oblique 45-degree corner bales.
 */
function drawOuterSquareTawara(ctx: CanvasRenderingContext2D): void {
  const edgeSpan = (OUTER_BALE_LINE - CORNER_CHAMFER) * 2;
  const balesPerSide = DOHYO_LAYOUT.edgeBalesPerSide;
  const baleLen = edgeSpan / balesPerSide - 1.4;
  const baleThickness = 11;

  // Four straight sides (N, E, S, W via 90-degree rotations)
  for (const rot of DOHYO_LAYOUT.tokudawaraAngles) {
    ctx.save();
    ctx.rotate(rot);
    const startX = -edgeSpan / 2;
    const step = edgeSpan / balesPerSide;

    for (let i = 0; i < balesPerSide; i++) {
      const cx = startX + step * (i + 0.5);
      drawStraightStrawBale(ctx, cx, -OUTER_BALE_LINE, baleLen, baleThickness, 0, 3);
    }
    ctx.restore();
  }

  // Four oblique 45-degree corner tawara (sumi-dawara)
  const cornerCenter = OUTER_BALE_LINE - CORNER_CHAMFER / 2;
  const cornerLen = Math.hypot(CORNER_CHAMFER, CORNER_CHAMFER) - 1.5;
  const cornerConfigs: ReadonlyArray<{ x: number; y: number; angle: number }> = [
    { x: -cornerCenter, y: -cornerCenter, angle: -Math.PI / 4 }, // NW
    { x: cornerCenter, y: -cornerCenter, angle: Math.PI / 4 }, // NE
    { x: cornerCenter, y: cornerCenter, angle: -Math.PI / 4 }, // SE
    { x: -cornerCenter, y: cornerCenter, angle: Math.PI / 4 }, // SW
  ];

  for (const corner of cornerConfigs) {
    drawStraightStrawBale(
      ctx,
      corner.x,
      corner.y,
      cornerLen,
      baleThickness + 0.8,
      corner.angle,
      3,
    );
  }
}

/**
 * Draw the swept sand ring, playable interior, 16 curved ring bales, 4 protruding tokudawara,
 * and shikiri-sen starting lines.
 */
function drawInnerRingAndBales(
  ctx: CanvasRenderingContext2D,
  ringRadius: number,
): void {
  // Subtle brushed pale-sand janome ("snake's eye") apron outside the circular bales
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, ringRadius + 13, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(247, 232, 200, 0.34)";
  ctx.lineWidth = 11;
  ctx.stroke();
  ctx.restore();

  // Playable circular sand interior
  const sandGrad = ctx.createRadialGradient(-16, -16, 18, 0, 0, ringRadius);
  sandGrad.addColorStop(0, "#f5ddb2");
  sandGrad.addColorStop(0.75, "#e2bc82");
  sandGrad.addColorStop(1, "#cfa162");
  ctx.beginPath();
  ctx.arc(0, 0, ringRadius, 0, Math.PI * 2);
  ctx.fillStyle = sandGrad;
  ctx.fill();

  // Subtle deterministic sand grain flecks for clay texture
  ctx.fillStyle = "rgba(128, 84, 32, 0.12)";
  for (let i = 0; i < 48; i++) {
    const a = i * 2.3999632297; // Golden angle distribution
    const r = Math.sqrt((i + 0.5) / 48) * (ringRadius - 14);
    ctx.beginPath();
    ctx.arc(Math.cos(a) * r, Math.sin(a) * r, 1.3 + (i % 3) * 0.45, 0, Math.PI * 2);
    ctx.fill();
  }

  // Faint clay recess grooves behind the 4 cardinal tokudawara (drainage notches)
  const baleCount = DOHYO_LAYOUT.ringBaleCount;
  const arcStep = (Math.PI * 2) / baleCount;
  for (const idx of CARDINAL_INDICES) {
    const mid = idx * arcStep;
    ctx.beginPath();
    ctx.arc(0, 0, ringRadius + 1.5, mid - arcStep * 0.44, mid + arcStep * 0.44);
    ctx.strokeStyle = "rgba(92, 54, 22, 0.28)";
    ctx.lineWidth = 6;
    ctx.lineCap = "round";
    ctx.stroke();
  }

  // Draw the 16 main ring bales first, then the 4 slightly protruding cardinal tokudawara
  const ringBaleThickness = 13.5;
  for (let i = 0; i < baleCount; i++) {
    if (CARDINAL_INDICES.has(i)) continue;
    const mid = i * arcStep;
    drawCurvedStrawBale(
      ctx,
      ringRadius,
      mid - arcStep / 2,
      mid + arcStep / 2,
      ringBaleThickness,
      false,
    );
  }

  for (const idx of CARDINAL_INDICES) {
    const mid = idx * arcStep;
    drawCurvedStrawBale(
      ctx,
      ringRadius + 6.5,
      mid - arcStep * 0.48,
      mid + arcStep * 0.48,
      ringBaleThickness + 0.8,
      true,
    );
  }

  // Center subtle clay mark
  ctx.beginPath();
  ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(122, 83, 24, 0.24)";
  ctx.fill();

  // White starting lines (shikiri-sen)
  ctx.strokeStyle = "#fff8eb";
  ctx.lineWidth = 5;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-44, -36);
  ctx.lineTo(-44, 36);
  ctx.moveTo(44, -36);
  ctx.lineTo(44, 36);
  ctx.stroke();
}

/**
 * Render the complete detailed traditional sumo dohyo centered at (0, 0) in logical arena units.
 */
export function drawDohyo(
  ctx: CanvasRenderingContext2D,
  ringRadius: number,
): void {
  drawWoodFloor(ctx);
  drawClimbingStairs(ctx);
  drawClayMound(ctx);
  drawOuterSquareTawara(ctx);
  drawInnerRingAndBales(ctx, ringRadius);
}

interface DohyoCacheEntry {
  canvas: HTMLCanvasElement;
  ringRadius: number;
  pixelSize: number;
}

let cachedDohyo: DohyoCacheEntry | null = null;

/**
 * Draw the static dohyo using an offscreen HiDPI cache so 60fps rendering costs a single drawImage.
 * Falls back cleanly to direct drawing when running without a DOM canvas factory.
 */
export function drawDohyoCached(
  ctx: CanvasRenderingContext2D,
  ringRadius: number,
  logicalToDeviceScale: number,
): void {
  const half = ARENA_SIZE / 2;

  // Fill oversized floor margin first so subtle screen-shake never exposes blank canvas edges
  ctx.fillStyle = WOOD_FLOOR_COLOR;
  ctx.fillRect(-half - 30, -half - 30, ARENA_SIZE + 60, ARENA_SIZE + 60);

  if (typeof document === "undefined") {
    drawDohyo(ctx, ringRadius);
    return;
  }

  const pixelSize = Math.max(64, Math.min(2048, Math.ceil(ARENA_SIZE * logicalToDeviceScale)));

  if (
    !cachedDohyo ||
    cachedDohyo.ringRadius !== ringRadius ||
    cachedDohyo.pixelSize !== pixelSize
  ) {
    const offscreen = cachedDohyo?.canvas ?? document.createElement("canvas");
    offscreen.width = pixelSize;
    offscreen.height = pixelSize;
    const offCtx = offscreen.getContext("2d");
    if (!offCtx) {
      drawDohyo(ctx, ringRadius);
      return;
    }

    const scale = pixelSize / ARENA_SIZE;
    offCtx.save();
    offCtx.setTransform(scale, 0, 0, scale, pixelSize / 2, pixelSize / 2);
    drawDohyo(offCtx, ringRadius);
    offCtx.restore();

    cachedDohyo = {
      canvas: offscreen,
      ringRadius,
      pixelSize,
    };
  }

  ctx.drawImage(cachedDohyo.canvas, -half, -half, ARENA_SIZE, ARENA_SIZE);
}
