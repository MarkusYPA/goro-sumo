import { START_OFFSET, WRESTLER_RADIUS } from "./constants";
import { sanitizeCustomization, type WrestlerCustomization } from "./customization";
import {
  applyMatchPull,
  applyMatchThrow,
  createMatchState,
  getCountdownCue,
  resetMatch,
  stepMatch,
  type MatchConfig,
  type MatchState,
} from "./match";
import {
  applyPull,
  applyThrow,
  createBody,
  createWorld,
  findBody,
  stepWorld,
  type StepResult,
  type WorldState,
} from "./physics";
import {
  sanitizeRoomDisplayName,
  type ClientMessage,
  type RoomFxEvent,
  type RoomPlayerInfo,
  type RoomSeat,
  type RoomStatus,
  type SerializedBody,
  type ServerMessage,
} from "./protocol";

const WARMUP_DUMMY_ID = "warmup-dummy";
const WARMUP_RESET_DELAY_SECONDS = 1.1;

export interface RoomTickOutput {
  phaseChanged: boolean;
  matchFinished: boolean;
  matchWinnerSeat: RoomSeat | null;
  events: RoomFxEvent[];
}

export type AddPlayerResult =
  | {
      ok: true;
      seat: RoomSeat;
      startedMatch: boolean;
      welcome: Extract<ServerMessage, { type: "welcome" }>;
      statusBroadcast: Extract<ServerMessage, { type: "room_status" }>;
    }
  | {
      ok: false;
      error: Extract<ServerMessage, { type: "error" }>;
    };

function createWarmupWorld(seat: RoomSeat): WorldState {
  return createWorld([
    createBody({
      id: seat,
      kind: "wrestler",
      x: -START_OFFSET,
      y: 0,
      angle: 0,
    }),
    createBody({
      id: WARMUP_DUMMY_ID,
      kind: "dummy",
      x: START_OFFSET,
      y: 0,
      angle: Math.PI,
      radius: WRESTLER_RADIUS,
      mass: 1.0,
      restitution: 0.52,
      friction: 0.4,
      linearDamping: 2.1,
      angularDamping: 1.9,
      throwable: true,
    }),
  ]);
}

function serializeWorldBodies(world: WorldState): SerializedBody[] {
  return world.bodies.map((b) => ({
    id: b.id,
    kind: b.kind,
    x: Math.round(b.x * 100) / 100,
    y: Math.round(b.y * 100) / 100,
    vx: Math.round(b.vx * 100) / 100,
    vy: Math.round(b.vy * 100) / 100,
    angle: Math.round(b.angle * 1000) / 1000,
    angularVelocity: Math.round(b.angularVelocity * 1000) / 1000,
    radius: b.radius,
    stamina: Math.round(b.stamina * 1000) / 1000,
    dashCooldown: Math.round(b.dashCooldown * 1000) / 1000,
    throwCooldown: Math.round(b.throwCooldown * 1000) / 1000,
    thrownTimer: Math.round(b.thrownTimer * 1000) / 1000,
    outOfRing: b.outOfRing,
  }));
}

/**
 * Pure, deterministic authoritative 2P room state engine shared by the SumoRoom
 * Durable Object and Vitest unit tests (zero DOM or Cloudflare runtime dependencies).
 */
export class RoomEngine {
  public readonly roomCode: string;
  public status: RoomStatus = "waiting";
  public players: Partial<Record<RoomSeat, RoomPlayerInfo>> = {};
  public warmupWorld: WorldState;
  public match: MatchState;
  public tickCount = 0;

  private warmupResetTimer: number | null = null;
  private pendingEvents: RoomFxEvent[] = [];

  constructor(roomCode: string, matchConfig: Partial<MatchConfig> = {}) {
    this.roomCode = roomCode;
    this.warmupWorld = createWarmupWorld("p1");
    this.match = createMatchState(matchConfig, { p1Id: "p1", p2Id: "p2" });
  }

  public getConnectedCount(): number {
    let count = 0;
    if (this.players.p1?.connected) count += 1;
    if (this.players.p2?.connected) count += 1;
    return count;
  }

  public getPlayersSnapshot(): Partial<Record<RoomSeat, RoomPlayerInfo>> {
    const out: Partial<Record<RoomSeat, RoomPlayerInfo>> = {};
    if (this.players.p1) out.p1 = { ...this.players.p1 };
    if (this.players.p2) out.p2 = { ...this.players.p2 };
    return out;
  }

  /**
   * Assign an incoming player to an open seat (`p1` or `p2`), starting the Best-of-3
   * match automatically once both seats are filled.
   */
  public addPlayer(options: {
    displayName?: string;
    customization?: Partial<WrestlerCustomization>;
    isAuthenticated?: boolean;
  } = {}): AddPlayerResult {
    let seat: RoomSeat | null = null;
    if (!this.players.p1 || !this.players.p1.connected) {
      seat = "p1";
    } else if (!this.players.p2 || !this.players.p2.connected) {
      seat = "p2";
    }

    if (!seat) {
      return {
        ok: false,
        error: {
          type: "error",
          code: "room_full",
          message: "This sumo ring already has 2 wrestlers.",
        },
      };
    }

    const fallbackName = seat === "p1" ? "Player 1" : "Player 2";
    this.players[seat] = {
      seat,
      displayName: sanitizeRoomDisplayName(options.displayName, fallbackName),
      customization: sanitizeCustomization(options.customization),
      connected: true,
      wantsRematch: false,
      isAuthenticated: Boolean(options.isAuthenticated),
    };

    let startedMatch = false;
    if (this.players.p1?.connected && this.players.p2?.connected) {
      this.status = "playing";
      this.players.p1.wantsRematch = false;
      this.players.p2.wantsRematch = false;
      resetMatch(this.match);
      this.pendingEvents = [];
      startedMatch = true;
    } else {
      this.status = "waiting";
      this.warmupWorld = createWarmupWorld(seat);
      this.warmupResetTimer = null;
    }

    const playersSnapshot = this.getPlayersSnapshot();
    return {
      ok: true,
      seat,
      startedMatch,
      welcome: {
        type: "welcome",
        roomCode: this.roomCode,
        seat,
        status: this.status,
        players: playersSnapshot,
      },
      statusBroadcast: {
        type: "room_status",
        status: this.status,
        players: playersSnapshot,
      },
    };
  }

  /**
   * Update a seated player's identity/customization (e.g. after WebSocket `join` message).
   */
  public updatePlayerIdentity(
    seat: RoomSeat,
    options: {
      displayName?: string;
      customization?: Partial<WrestlerCustomization>;
      isAuthenticated?: boolean;
    },
  ): Extract<ServerMessage, { type: "room_status" }> | null {
    const player = this.players[seat];
    if (!player) return null;

    if (options.displayName !== undefined) {
      player.displayName = sanitizeRoomDisplayName(
        options.displayName,
        seat === "p1" ? "Player 1" : "Player 2",
      );
    }
    if (options.customization !== undefined) {
      player.customization = sanitizeCustomization(options.customization);
    }
    if (options.isAuthenticated !== undefined) {
      player.isAuthenticated = options.isAuthenticated;
    }

    return {
      type: "room_status",
      status: this.status,
      players: this.getPlayersSnapshot(),
    };
  }

  /**
   * Handle a player disconnecting from the room.
   */
  public removePlayer(
    seat: RoomSeat,
  ): Extract<ServerMessage, { type: "room_status" }> {
    const existing = this.players[seat];
    if (existing) {
      existing.connected = false;
      existing.wantsRematch = false;
    }

    const remainingSeat: RoomSeat | null =
      this.players.p1?.connected
        ? "p1"
        : this.players.p2?.connected
          ? "p2"
          : null;

    if (!remainingSeat) {
      this.players = {};
      this.status = "waiting";
      this.warmupWorld = createWarmupWorld("p1");
      this.warmupResetTimer = null;
      resetMatch(this.match);
    } else if (this.status === "playing") {
      this.status = "opponent_left";
    } else {
      delete this.players[seat];
      this.status = "waiting";
    }

    return {
      type: "room_status",
      status: this.status,
      players: this.getPlayersSnapshot(),
      reason: this.status === "opponent_left" ? "opponent_disconnected" : undefined,
    };
  }

  /**
   * Process a validated ClientMessage for a given seat.
   * Returns an optional immediate status broadcast (e.g., rematch vote or identity update).
   */
  public handleClientMessage(
    seat: RoomSeat,
    msg: ClientMessage,
  ): {
    statusBroadcast?: Extract<ServerMessage, { type: "room_status" }>;
    rematchStarted?: boolean;
  } {
    const player = this.players[seat];
    if (!player || !player.connected) return {};

    switch (msg.type) {
      case "join": {
        const broadcast = this.updatePlayerIdentity(seat, {
          displayName: msg.displayName,
          customization: msg.customization,
        });
        return broadcast ? { statusBroadcast: broadcast } : {};
      }

      case "pull": {
        if (this.status === "waiting") {
          const result = applyPull(this.warmupWorld, {
            bodyId: seat,
            anchorOffset: msg.anchorOffset,
            pullVector: msg.pullVector,
          });
          if (result.applied) {
            this.pendingEvents.push({
              kind: "dash",
              bodyId: seat,
              strength: result.strength,
              leverFraction: result.leverFraction,
              deltaVx: result.deltaVx,
              deltaVy: result.deltaVy,
              deltaAngularVelocity: result.deltaAngularVelocity,
            });
          }
          return {};
        }

        if (this.status === "playing") {
          const result = applyMatchPull(this.match, {
            bodyId: seat,
            anchorOffset: msg.anchorOffset,
            pullVector: msg.pullVector,
          });
          if (result?.applied) {
            this.pendingEvents.push({
              kind: "dash",
              bodyId: seat,
              strength: result.strength,
              leverFraction: result.leverFraction,
              deltaVx: result.deltaVx,
              deltaVy: result.deltaVy,
              deltaAngularVelocity: result.deltaAngularVelocity,
            });
          }
        }
        return {};
      }

      case "throw": {
        if (this.status === "waiting") {
          const result = applyThrow(this.warmupWorld, {
            throwerId: seat,
            targetId: msg.targetId,
            anchorOffset: msg.anchorOffset,
            pullVector: msg.pullVector,
            slipped: msg.slipped,
          });
          if (result.applied) {
            this.pendingEvents.push({
              kind: "throw",
              throwerId: seat,
              targetId: msg.targetId,
              strength: result.strength,
              leverFraction: result.leverFraction,
              slipped: result.slipped,
              targetDeltaVx: result.targetDeltaVx,
              targetDeltaVy: result.targetDeltaVy,
              targetDeltaAngularVelocity: result.targetDeltaAngularVelocity,
              throwerDeltaVx: result.throwerDeltaVx,
              throwerDeltaVy: result.throwerDeltaVy,
            });
          }
          return {};
        }

        if (this.status === "playing") {
          const result = applyMatchThrow(this.match, {
            throwerId: seat,
            targetId: msg.targetId,
            anchorOffset: msg.anchorOffset,
            pullVector: msg.pullVector,
            slipped: msg.slipped,
          });
          if (result?.applied) {
            this.pendingEvents.push({
              kind: "throw",
              throwerId: seat,
              targetId: msg.targetId,
              strength: result.strength,
              leverFraction: result.leverFraction,
              slipped: result.slipped,
              targetDeltaVx: result.targetDeltaVx,
              targetDeltaVy: result.targetDeltaVy,
              targetDeltaAngularVelocity: result.targetDeltaAngularVelocity,
              throwerDeltaVx: result.throwerDeltaVx,
              throwerDeltaVy: result.throwerDeltaVy,
            });
          }
        }
        return {};
      }

      case "rematch": {
        if (this.status !== "playing" || this.match.phase !== "match_over") {
          return {};
        }
        player.wantsRematch = true;

        const bothReady = Boolean(
          this.players.p1?.connected &&
            this.players.p2?.connected &&
            this.players.p1.wantsRematch &&
            this.players.p2.wantsRematch,
        );

        if (bothReady && this.players.p1 && this.players.p2) {
          this.players.p1.wantsRematch = false;
          this.players.p2.wantsRematch = false;
          resetMatch(this.match);
          this.pendingEvents = [];
          return {
            rematchStarted: true,
            statusBroadcast: {
              type: "room_status",
              status: this.status,
              players: this.getPlayersSnapshot(),
              reason: "rematch_started",
            },
          };
        }

        return {
          statusBroadcast: {
            type: "room_status",
            status: this.status,
            players: this.getPlayersSnapshot(),
          },
        };
      }

      case "ping":
        return {};
    }
  }

  /**
   * Advance the room simulation by one fixed physics timestep `dt`.
   */
  public step(dt: number = this.match.world.config.fixedDt): RoomTickOutput {
    this.tickCount += 1;
    let phaseChanged = false;
    let matchFinished = false;
    let matchWinnerSeat: RoomSeat | null = null;

    if (this.status === "waiting") {
      const step = stepWorld(this.warmupWorld, dt);
      this.collectStepEvents(step);

      if (step.ringOuts.length > 0 && this.warmupResetTimer === null) {
        this.warmupResetTimer = WARMUP_RESET_DELAY_SECONDS;
      }

      if (this.warmupResetTimer !== null) {
        this.warmupResetTimer -= dt;
        if (this.warmupResetTimer <= 0) {
          const activeSeat: RoomSeat = this.players.p1?.connected ? "p1" : "p2";
          this.warmupWorld = createWarmupWorld(activeSeat);
          this.warmupResetTimer = null;
        }
      }
    } else if (this.status === "playing") {
      const matchStep = stepMatch(this.match, dt);
      phaseChanged = matchStep.phaseChanged;
      matchFinished = matchStep.matchFinished;
      if (matchStep.step) {
        this.collectStepEvents(matchStep.step);
      }
      if (matchFinished && (this.match.matchWinnerId === "p1" || this.match.matchWinnerId === "p2")) {
        matchWinnerSeat = this.match.matchWinnerId;
      }
    }

    const events = this.pendingEvents;
    this.pendingEvents = [];
    return {
      phaseChanged,
      matchFinished,
      matchWinnerSeat,
      events,
    };
  }

  /**
   * Build the compact authoritative state snapshot broadcast to both players.
   */
  public buildStateSnapshot(serverTime: number = Date.now()): Extract<
    ServerMessage,
    { type: "state" }
  > {
    const isWarmup = this.status === "waiting";
    const activeWorld = isWarmup ? this.warmupWorld : this.match.world;

    return {
      type: "state",
      tick: this.tickCount,
      serverTime,
      status: this.status,
      phase: isWarmup ? "warmup" : this.match.phase,
      roundNumber: this.match.roundNumber,
      roundsToWin: this.match.config.roundsToWin,
      scores: {
        p1: this.match.scores.p1,
        p2: this.match.scores.p2,
      },
      countdownCue: isWarmup ? null : getCountdownCue(this.match),
      lastRoundResult: isWarmup ? null : this.match.lastRoundResult,
      matchWinnerId: isWarmup ? null : this.match.matchWinnerId,
      bodies: serializeWorldBodies(activeWorld),
    };
  }

  /**
   * Expose the active physics world (for server helpers/tests).
   */
  public getActiveWorld(): WorldState {
    return this.status === "waiting" ? this.warmupWorld : this.match.world;
  }

  public getBody(bodyId: string) {
    return findBody(this.getActiveWorld(), bodyId);
  }

  private collectStepEvents(step: StepResult): void {
    for (let i = 0; i < step.collisions.length; i++) {
      this.pendingEvents.push({ kind: "collision", event: step.collisions[i] });
    }
    for (let i = 0; i < step.ringOuts.length; i++) {
      this.pendingEvents.push({ kind: "ring_out", bodyId: step.ringOuts[i].bodyId });
    }
  }
}
