import {
  ARENA_SIZE,
  RING_RADIUS,
  START_OFFSET,
  WRESTLER_RADIUS,
  type HealthResponse,
} from "../shared/constants";

function drawWrestler(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  facingAngle: number,
  mawashiColor: string,
  label: string,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(facingAngle);

  // Drop shadow
  ctx.beginPath();
  ctx.arc(0, 4, WRESTLER_RADIUS, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(0, 0, 0, 0.24)";
  ctx.fill();

  // Body
  ctx.beginPath();
  ctx.arc(0, 0, WRESTLER_RADIUS, 0, Math.PI * 2);
  ctx.fillStyle = "#f4c29f";
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#5c3a21";
  ctx.stroke();

  // Mawashi (belt) band
  ctx.beginPath();
  ctx.arc(0, 0, WRESTLER_RADIUS - 3, Math.PI * 0.65, Math.PI * 1.35);
  ctx.strokeStyle = mawashiColor;
  ctx.lineWidth = 10;
  ctx.lineCap = "round";
  ctx.stroke();

  // Topknot (chonmage) pointing forward
  ctx.beginPath();
  ctx.ellipse(4, 0, 11, 7, 0, 0, Math.PI * 2);
  ctx.fillStyle = "#1f1a17";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(-6, 0, 6, 0, Math.PI * 2);
  ctx.fillStyle = "#1f1a17";
  ctx.fill();

  ctx.restore();

  // Small tag below wrestler
  ctx.save();
  ctx.font = "700 13px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillStyle = "#3f2614";
  ctx.fillText(label, x, y + WRESTLER_RADIUS + 18);
  ctx.restore();
}

function renderPreviewDohyo(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = ARENA_SIZE * dpr;
  canvas.height = ARENA_SIZE * dpr;
  ctx.scale(dpr, dpr);

  const cx = ARENA_SIZE / 2;
  const cy = ARENA_SIZE / 2;

  // Clay platform background
  ctx.fillStyle = "#8a5a36";
  ctx.fillRect(0, 0, ARENA_SIZE, ARENA_SIZE);

  // Subtle square dohyo mat
  const pad = 28;
  ctx.fillStyle = "#b88454";
  ctx.fillRect(pad, pad, ARENA_SIZE - pad * 2, ARENA_SIZE - pad * 2);
  ctx.strokeStyle = "#6e4222";
  ctx.lineWidth = 4;
  ctx.strokeRect(pad, pad, ARENA_SIZE - pad * 2, ARENA_SIZE - pad * 2);

  // Sand ring interior
  const sandGrad = ctx.createRadialGradient(cx, cy, 20, cx, cy, RING_RADIUS);
  sandGrad.addColorStop(0, "#efd3a2");
  sandGrad.addColorStop(1, "#d9b073");
  ctx.beginPath();
  ctx.arc(cx, cy, RING_RADIUS, 0, Math.PI * 2);
  ctx.fillStyle = sandGrad;
  ctx.fill();

  // Straw bale boundary (tawara)
  ctx.beginPath();
  ctx.arc(cx, cy, RING_RADIUS, 0, Math.PI * 2);
  ctx.strokeStyle = "#c9973e";
  ctx.lineWidth = 14;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, RING_RADIUS, 0, Math.PI * 2);
  ctx.setLineDash([12, 10]);
  ctx.strokeStyle = "#7a5318";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.setLineDash([]);

  // Starting lines (shikiri-sen)
  ctx.strokeStyle = "#fff7e6";
  ctx.lineWidth = 5;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(cx - 44, cy - 36);
  ctx.lineTo(cx - 44, cy + 36);
  ctx.moveTo(cx + 44, cy - 36);
  ctx.lineTo(cx + 44, cy + 36);
  ctx.stroke();

  // Two placeholder wrestlers facing off
  drawWrestler(ctx, cx - START_OFFSET, cy, 0, "#d9463e", "YOU");
  drawWrestler(ctx, cx + START_OFFSET, cy, Math.PI, "#2563eb", "RIVAL");
}

async function checkWorkerHealth(): Promise<void> {
  const dot = document.getElementById("status-dot");
  const text = document.getElementById("status-text");
  if (!dot || !text) return;

  try {
    const res = await fetch("/api/health");
    const data = (await res.json()) as HealthResponse;
    if (!res.ok || !data.ok) {
      dot.className = "status-dot err";
      text.textContent = `${data.app} (${data.env}) — API ok · D1 ${data.db.status}`;
      return;
    }

    const dbLabel =
      data.db.status === "ok"
        ? data.db.schemaVersion
          ? `D1 ok (v${data.db.schemaVersion})`
          : "D1 ok (unmigrated)"
        : `D1 ${data.db.status}`;

    dot.className = "status-dot ok";
    text.textContent = `${data.app} v${data.version} [${data.env}] — API ok · ${dbLabel}`;
  } catch (err) {
    dot.className = "status-dot err";
    const msg = err instanceof Error ? err.message : "unreachable";
    text.textContent = `Worker API error (${msg})`;
  }
}

const canvas = document.getElementById("dohyo");
if (canvas instanceof HTMLCanvasElement) {
  renderPreviewDohyo(canvas);
}
void checkWorkerHealth();
