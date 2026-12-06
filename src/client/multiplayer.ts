import type { WrestlerCustomization } from "../shared/customization";
import {
  DEFAULT_PHYSICS_CONFIG,
  createBody,
  createWorld,
  normalizeAngle,
  type Body,
  type PullInput,
  type ThrowInput,
  type WorldState,
} from "../shared/physics";
import type {
  ClientMessage,
  RoomFxEvent,
  RoomPlayerInfo,
  RoomSeat,
  RoomStatus,
  SerializedBody,
  ServerMessage,
} from "../shared/protocol";

export type StateSnapshot = Extract<ServerMessage, { type: "state" }>;

const INTERP_WINDOW_MS = 60;
const TELEPORT_SNAP_DISTANCE = 115;
const PING_INTERVAL_MS = 5000;

/**
 * Shortest-arc linear interpolation between two angles in radians (handles ±π wrap cleanly).
 */
export function lerpAngle(from: number, to: number, t: number): number {
  let diff = normalizeAngle(to - from);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return normalizeAngle(from + diff * t);
}

function serializedToBody(s: SerializedBody): Body {
  const body = createBody({
    id: s.id,
    kind: s.kind,
    x: s.x,
    y: s.y,
    vx: s.vx,
    vy: s.vy,
    angle: s.angle,
    angularVelocity: s.angularVelocity,
    radius: s.radius,
    stamina: s.stamina,
    dashCooldown: s.dashCooldown,
    throwCooldown: s.throwCooldown,
    thrownTimer: s.thrownTimer,
  });
  body.outOfRing = s.outOfRing;
  return body;
}

/**
 * Build a smooth 60fps interpolated WorldState between two consecutive server snapshots.
 */
export function buildInterpolatedWorld(
  prev: StateSnapshot | null,
  curr: StateSnapshot,
  alpha: number,
): WorldState {
  const t = Math.min(Math.max(alpha, 0), 1);
  const prevById = new Map<string, SerializedBody>();
  if (prev && prev.phase === curr.phase && prev.roundNumber === curr.roundNumber) {
    for (let i = 0; i < prev.bodies.length; i++) {
      prevById.set(prev.bodies[i].id, prev.bodies[i]);
    }
  }

  const bodies: Body[] = curr.bodies.map((nextBody) => {
    const oldBody = prevById.get(nextBody.id);
    if (!oldBody) {
      return serializedToBody(nextBody);
    }

    const dist = Math.hypot(nextBody.x - oldBody.x, nextBody.y - oldBody.y);
    if (dist > TELEPORT_SNAP_DISTANCE) {
      return serializedToBody(nextBody);
    }

    const body = serializedToBody(nextBody);
    body.x = oldBody.x + (nextBody.x - oldBody.x) * t;
    body.y = oldBody.y + (nextBody.y - oldBody.y) * t;
    body.angle = lerpAngle(oldBody.angle, nextBody.angle, t);
    return body;
  });

  const world = createWorld(bodies, DEFAULT_PHYSICS_CONFIG);
  world.tick = curr.tick;
  return world;
}

export interface MultiplayerClientOptions {
  roomCode: string;
  displayName: string;
  customization: WrestlerCustomization;
  token: string | null;
  onWelcome: (msg: Extract<ServerMessage, { type: "welcome" }>) => void;
  onRoomStatus: (msg: Extract<ServerMessage, { type: "room_status" }>) => void;
  onState: (snapshot: StateSnapshot, prevSnapshot: StateSnapshot | null) => void;
  onEvents: (events: readonly RoomFxEvent[]) => void;
  onError: (msg: Extract<ServerMessage, { type: "error" }>) => void;
  onDisconnect: (reason: string) => void;
}

/**
 * WebSocket client for Online 2P rooms with 2-snapshot interpolation buffer and heartbeat pings.
 */
export class MultiplayerClient {
  public readonly roomCode: string;
  public seat: RoomSeat | null = null;
  public status: RoomStatus = "waiting";
  public players: Partial<Record<RoomSeat, RoomPlayerInfo>> = {};
  public pingMs: number | null = null;

  private readonly options: MultiplayerClientOptions;
  private socket: WebSocket | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private prevSnapshot: StateSnapshot | null = null;
  private currSnapshot: StateSnapshot | null = null;
  private snapshotReceivedAt = 0;
  private closedByClient = false;

  constructor(options: MultiplayerClientOptions) {
    this.options = options;
    this.roomCode = options.roomCode;
  }

  public connect(): void {
    this.closedByClient = false;
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${window.location.host}/ws/room/${encodeURIComponent(this.roomCode)}`;
    const ws = new WebSocket(wsUrl);
    this.socket = ws;

    ws.addEventListener("open", () => {
      this.send({
        type: "join",
        displayName: this.options.displayName,
        customization: this.options.customization,
        ...(this.options.token ? { token: this.options.token } : {}),
      });

      this.pingTimer = setInterval(() => {
        this.send({ type: "ping", clientTime: Date.now() });
      }, PING_INTERVAL_MS);
    });

    ws.addEventListener("message", (event) => {
      if (typeof event.data !== "string") return;
      let msg: ServerMessage;
      try {
        msg = JSON.parse(event.data) as ServerMessage;
      } catch {
        return;
      }
      this.handleServerMessage(msg);
    });

    ws.addEventListener("close", (event) => {
      this.clearPingTimer();
      this.socket = null;
      if (!this.closedByClient) {
        this.options.onDisconnect(event.reason || "Connection closed");
      }
    });

    ws.addEventListener("error", () => {
      // Close event handles cleanup & callback cleanly.
    });
  }

  public disconnect(): void {
    this.closedByClient = true;
    this.clearPingTimer();
    if (this.socket) {
      try {
        this.socket.close(1000, "Client left room");
      } catch {
        // Ignore already-closed socket.
      }
      this.socket = null;
    }
  }

  public sendPull(input: PullInput): void {
    this.send({
      type: "pull",
      anchorOffset: input.anchorOffset,
      pullVector: input.pullVector,
    });
  }

  public sendThrow(input: ThrowInput): void {
    this.send({
      type: "throw",
      targetId: input.targetId,
      anchorOffset: input.anchorOffset,
      pullVector: input.pullVector,
      ...(input.slipped ? { slipped: true } : {}),
    });
  }

  public sendRematch(): void {
    this.send({ type: "rematch" });
  }

  public getLatestSnapshot(): StateSnapshot | null {
    return this.currSnapshot;
  }

  /**
   * Build the smoothly interpolated WorldState for the current animation frame.
   */
  public getRenderWorld(nowMs: number = performance.now()): WorldState | null {
    if (!this.currSnapshot) return null;
    const elapsed = Math.max(0, nowMs - this.snapshotReceivedAt);
    const alpha = Math.min(elapsed / INTERP_WINDOW_MS, 1);
    return buildInterpolatedWorld(this.prevSnapshot, this.currSnapshot, alpha);
  }

  private handleServerMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case "welcome":
        this.seat = msg.seat;
        this.status = msg.status;
        this.players = msg.players;
        this.options.onWelcome(msg);
        break;

      case "room_status":
        this.status = msg.status;
        this.players = msg.players;
        this.options.onRoomStatus(msg);
        break;

      case "state": {
        const previous = this.currSnapshot;
        this.prevSnapshot = previous;
        this.currSnapshot = msg;
        this.snapshotReceivedAt = performance.now();
        this.status = msg.status;
        this.options.onState(msg, previous);
        break;
      }

      case "events":
        this.options.onEvents(msg.events);
        break;

      case "pong":
        this.pingMs = Math.max(0, Date.now() - msg.clientTime);
        break;

      case "error":
        this.options.onError(msg);
        break;
    }
  }

  private send(msg: ClientMessage): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    try {
      this.socket.send(JSON.stringify(msg));
    } catch {
      // Ignore send failure during disconnect.
    }
  }

  private clearPingTimer(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }
}
