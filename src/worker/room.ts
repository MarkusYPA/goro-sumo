import { DurableObject } from "cloudflare:workers";
import {
  normalizeRoomCode,
  parseClientMessage,
  type RoomSeat,
  type ServerMessage,
} from "../shared/protocol";
import { RoomEngine } from "../shared/room-engine";
import type { WorkerBindings } from "./index";
import { authenticateRequest, mapRowToProfile } from "./profiles";
import { recordProfileMatchStat } from "./stats";

const SIM_HZ = 60;
const SIM_DT = 1 / SIM_HZ;
const SIM_INTERVAL_MS = Math.round(1000 / SIM_HZ);
const SNAPSHOT_EVERY_N_TICKS = 3; // ~20Hz state snapshots
const IDLE_TIMEOUT_MS = 120_000; // 2-minute idle timeout for free-tier safety

interface SocketAttachment {
  seat: RoomSeat;
  profileId?: string;
}

/**
 * Authoritative Cloudflare Durable Object hosting a single 2-player Sumo Superdash ring.
 * Uses SQLite storage + WebSocket Hibernation API and runs the shared deterministic physics engine.
 */
export class SumoRoom extends DurableObject<WorkerBindings> {
  private engine: RoomEngine | null = null;
  private simTimer: ReturnType<typeof setInterval> | null = null;
  private lastActivityMs = Date.now();
  private lastStepTimeMs = Date.now();
  private simAccumulator = 0;
  private matchStatsRecorded = false;

  constructor(ctx: DurableObjectState, env: WorkerBindings) {
    super(ctx, env);
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    const url = new URL(request.url);
    const code = normalizeRoomCode(url.searchParams.get("code")) ?? "ROOM";
    const engine = await this.ensureEngine(code);

    const added = engine.addPlayer();
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    if (!added.ok) {
      server.accept();
      this.sendJson(server, added.error);
      server.close(1008, "Room full");
      return new Response(null, { status: 101, webSocket: client });
    }

    this.ctx.acceptWebSocket(server);
    const attachment: SocketAttachment = { seat: added.seat };
    server.serializeAttachment(attachment);

    this.touchActivity();
    if (added.startedMatch) {
      this.matchStatsRecorded = false;
    }
    this.sendJson(server, added.welcome);
    this.broadcast(added.statusBroadcast);
    this.broadcast(engine.buildStateSnapshot(Date.now()));

    this.ensureSimLoopRunning();
    await this.scheduleIdleAlarm();
    await this.notifyMatchmaker(engine.roomCode, engine.getConnectedCount());

    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    if (typeof message !== "string") {
      this.sendJson(ws, {
        type: "error",
        code: "invalid_message",
        message: "Expected text JSON frame.",
      });
      return;
    }

    const parsed = parseClientMessage(message);
    if (!parsed) {
      this.sendJson(ws, {
        type: "error",
        code: "invalid_message",
        message: "Malformed message payload.",
      });
      return;
    }

    const attachment = ws.deserializeAttachment() as SocketAttachment | null;
    if (!attachment?.seat) return;

    this.touchActivity();
    const engine = await this.ensureEngine("ROOM");

    if (parsed.type === "ping") {
      this.sendJson(ws, {
        type: "pong",
        clientTime: parsed.clientTime,
        serverTime: Date.now(),
      });
      return;
    }

    // Optional Bearer token verification against D1 on join so signed-in profiles are authoritative
    if (parsed.type === "join" && parsed.token && this.env?.DB) {
      try {
        const row = await authenticateRequest(this.env.DB, `Bearer ${parsed.token}`);
        if (row) {
          const profile = mapRowToProfile(row);
          const updatedAttachment: SocketAttachment = {
            seat: attachment.seat,
            profileId: profile.id,
          };
          ws.serializeAttachment(updatedAttachment);

          const statusBroadcast = engine.updatePlayerIdentity(attachment.seat, {
            displayName: profile.username,
            customization: parsed.customization ?? profile.customization,
            isAuthenticated: true,
          });
          if (statusBroadcast) {
            this.broadcast(statusBroadcast);
          }
          return;
        }
      } catch {
        // Fall through to guest join if D1 lookup fails temporarily.
      }
    }

    const handled = engine.handleClientMessage(attachment.seat, parsed);
    if (handled.statusBroadcast) {
      this.broadcast(handled.statusBroadcast);
    }
    if (handled.rematchStarted) {
      this.matchStatsRecorded = false;
      this.broadcast(engine.buildStateSnapshot(Date.now()));
    }

    this.ensureSimLoopRunning();
    await this.scheduleIdleAlarm();
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    await this.handleSocketDisconnect(ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.handleSocketDisconnect(ws);
  }

  override async alarm(): Promise<void> {
    const sockets = this.ctx.getWebSockets();
    const idleFor = Date.now() - this.lastActivityMs;

    if (sockets.length === 0 || idleFor >= IDLE_TIMEOUT_MS - 1000) {
      this.stopSimLoop();
      for (const ws of sockets) {
        try {
          this.sendJson(ws, {
            type: "error",
            code: "idle_timeout",
            message: "Room closed after inactivity.",
          });
          ws.close(1000, "Idle timeout");
        } catch {
          // Ignore sockets already closed.
        }
      }
      const roomCode = this.engine?.roomCode ?? (await this.ctx.storage.get<string>("roomCode"));
      this.engine = null;
      await this.ctx.storage.deleteAll();
      if (roomCode) {
        await this.notifyMatchmaker(roomCode, 0);
      }
      return;
    }

    // Still active — reschedule next idle check
    await this.scheduleIdleAlarm();
  }

  private async handleSocketDisconnect(ws: WebSocket): Promise<void> {
    const attachment = ws.deserializeAttachment() as SocketAttachment | null;
    if (attachment?.seat && this.engine) {
      const statusBroadcast = this.engine.removePlayer(attachment.seat);
      this.broadcast(statusBroadcast, ws);
      this.broadcast(this.engine.buildStateSnapshot(Date.now()), ws);
    }

    const remaining = this.ctx.getWebSockets().filter((s) => s !== ws);
    const roomCode = this.engine?.roomCode ?? (await this.ctx.storage.get<string>("roomCode"));
    if (remaining.length === 0) {
      this.stopSimLoop();
      this.engine = null;
    }
    if (roomCode) {
      await this.notifyMatchmaker(roomCode, remaining.length);
    }
  }

  private async notifyMatchmaker(code: string, playerCount: number): Promise<void> {
    if (!this.env?.MATCHMAKER) return;
    try {
      await this.env.MATCHMAKER.getByName("global").reportRoomState(code, playerCount);
    } catch {
      // Never block or break active gameplay if matchmaker reporting fails transiently.
    }
  }

  private async ensureEngine(fallbackCode: string): Promise<RoomEngine> {
    if (this.engine) return this.engine;
    const storedCode = await this.ctx.storage.get<string>("roomCode");
    const code = storedCode ?? fallbackCode;
    if (!storedCode) {
      await this.ctx.storage.put("roomCode", code);
    }
    this.engine = new RoomEngine(code);
    return this.engine;
  }

  private touchActivity(): void {
    this.lastActivityMs = Date.now();
  }

  private async scheduleIdleAlarm(): Promise<void> {
    await this.ctx.storage.setAlarm(Date.now() + IDLE_TIMEOUT_MS);
  }

  private ensureSimLoopRunning(): void {
    if (this.simTimer !== null) return;
    if (this.ctx.getWebSockets().length === 0) return;

    this.lastStepTimeMs = Date.now();
    this.simAccumulator = 0;

    this.simTimer = setInterval(() => {
      this.tickSimulation();
    }, SIM_INTERVAL_MS);
  }

  private stopSimLoop(): void {
    if (this.simTimer !== null) {
      clearInterval(this.simTimer);
      this.simTimer = null;
    }
  }

  private tickSimulation(): void {
    const sockets = this.ctx.getWebSockets();
    if (!this.engine || sockets.length === 0) {
      this.stopSimLoop();
      return;
    }

    const now = Date.now();
    const rawDt = Math.min(Math.max((now - this.lastStepTimeMs) / 1000, 0), 0.05);
    this.lastStepTimeMs = now;
    this.simAccumulator += rawDt;

    let shouldBroadcastState = false;
    const collectedEvents: Extract<ServerMessage, { type: "events" }>["events"] = [];

    while (this.simAccumulator >= SIM_DT) {
      this.simAccumulator -= SIM_DT;
      const tickOut = this.engine.step(SIM_DT);

      if (tickOut.events.length > 0) {
        collectedEvents.push(...tickOut.events);
      }
      if (tickOut.phaseChanged || tickOut.matchFinished) {
        shouldBroadcastState = true;
      }
      if (tickOut.matchFinished && tickOut.matchWinnerSeat && !this.matchStatsRecorded) {
        this.matchStatsRecorded = true;
        void this.persistOnlineMatchStats(tickOut.matchWinnerSeat);
      }
      if (this.engine.tickCount % SNAPSHOT_EVERY_N_TICKS === 0) {
        shouldBroadcastState = true;
      }
    }

    if (collectedEvents.length > 0) {
      this.broadcast({ type: "events", events: collectedEvents });
    }
    if (shouldBroadcastState) {
      this.broadcast(this.engine.buildStateSnapshot(now));
    }
  }

  private async persistOnlineMatchStats(winnerSeat: RoomSeat): Promise<void> {
    if (!this.env?.DB || !this.engine) return;
    const scores = { ...this.engine.match.scores };
    const sockets = this.ctx.getWebSockets();

    for (let i = 0; i < sockets.length; i++) {
      const attachment = sockets[i].deserializeAttachment() as SocketAttachment | null;
      if (!attachment?.seat || !attachment.profileId) continue;

      const won = attachment.seat === winnerSeat;
      const ringOuts = attachment.seat === "p1" ? scores.p1 : scores.p2;
      try {
        await recordProfileMatchStat(this.env.DB, attachment.profileId, {
          mode: "online",
          won,
          ringOuts,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unknown D1 error";
        console.error(JSON.stringify({ event: "online_stats_error", message }));
      }
    }
  }

  private sendJson(ws: WebSocket, msg: ServerMessage): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // Ignore send errors on closing sockets.
    }
  }

  private broadcast(msg: ServerMessage, exclude?: WebSocket): void {
    const payload = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === exclude) continue;
      try {
        ws.send(payload);
      } catch {
        // Ignore broken sockets; webSocketClose/webSocketError cleans them up.
      }
    }
  }
}
