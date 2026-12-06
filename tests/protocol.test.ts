import { describe, expect, it } from "vitest";
import { createSeededRng } from "../src/shared/bot";
import { RING_RADIUS, START_OFFSET } from "../src/shared/constants";
import {
  ROOM_CODE_ALPHABET,
  generateRoomCode,
  normalizeRoomCode,
  parseClientMessage,
} from "../src/shared/protocol";
import { RoomEngine } from "../src/shared/room-engine";
import { app, type WorkerBindings } from "../src/worker/index";

function stepEngineSeconds(engine: RoomEngine, seconds: number): void {
  const dt = engine.match.world.config.fixedDt;
  const ticks = Math.ceil(seconds / dt);
  for (let i = 0; i < ticks; i++) {
    engine.step(dt);
  }
}

describe("multiplayer protocol & room code helpers", () => {
  it("generates and validates 4-letter room codes cleanly", () => {
    const rng = createSeededRng(77);
    for (let i = 0; i < 20; i++) {
      const code = generateRoomCode(rng);
      expect(code).toHaveLength(4);
      expect(normalizeRoomCode(code)).toBe(code);
      for (const ch of code) {
        expect(ROOM_CODE_ALPHABET).toContain(ch);
      }
    }

    expect(normalizeRoomCode("  yoko ")).toBe("YOKO");
    expect(normalizeRoomCode("AB12")).toBeNull();
    expect(normalizeRoomCode("ABC")).toBeNull();
    expect(normalizeRoomCode("ABCDE")).toBeNull();
  });

  it("parses valid client WebSocket frames and rejects malformed payloads", () => {
    expect(
      parseClientMessage(
        JSON.stringify({
          type: "pull",
          anchorOffset: { x: 10, y: -5 },
          pullVector: { x: 80, y: 0 },
        }),
      ),
    ).toEqual({
      type: "pull",
      anchorOffset: { x: 10, y: -5 },
      pullVector: { x: 80, y: 0 },
    });

    expect(
      parseClientMessage(
        JSON.stringify({
          type: "throw",
          targetId: "p2",
          anchorOffset: { x: 8, y: 0 },
          pullVector: { x: 110, y: -20 },
          slipped: true,
        }),
      ),
    ).toEqual({
      type: "throw",
      targetId: "p2",
      anchorOffset: { x: 8, y: 0 },
      pullVector: { x: 110, y: -20 },
      slipped: true,
    });
    expect(parseClientMessage(JSON.stringify({ type: "grab_start" }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ type: "rematch" }))).toEqual({
      type: "rematch",
    });
    expect(parseClientMessage(JSON.stringify({ type: "ping", clientTime: 1234 }))).toEqual({
      type: "ping",
      clientTime: 1234,
    });

    expect(parseClientMessage("not json")).toBeNull();
    expect(parseClientMessage(JSON.stringify({ type: "unknown" }))).toBeNull();
    expect(
      parseClientMessage(
        JSON.stringify({
          type: "pull",
          anchorOffset: { x: "bad", y: 0 },
          pullVector: { x: 10, y: 0 },
        }),
      ),
    ).toBeNull();
  });
});

describe("authoritative RoomEngine lifecycle", () => {
  it("supports solo warm-up, auto-starts Best-of-3 when 2nd player joins, and rejects 3rd player", () => {
    const engine = new RoomEngine("YOKO", {
      roundsToWin: 2,
      countdownSeconds: 0.3,
      roundOverSeconds: 0.25,
    });

    // Player 1 enters warm-up ring
    const p1Join = engine.addPlayer({ displayName: "Koto" });
    expect(p1Join.ok).toBe(true);
    if (!p1Join.ok) return;
    expect(p1Join.seat).toBe("p1");
    expect(p1Join.startedMatch).toBe(false);
    expect(engine.status).toBe("waiting");

    // Player 1 can dash in the warm-up ring while waiting
    engine.handleClientMessage("p1", {
      type: "pull",
      anchorOffset: { x: 0, y: 0 },
      pullVector: { x: 120, y: 0 },
    });
    const warmupOut = engine.step();
    expect(warmupOut.events.some((e) => e.kind === "dash" && e.bodyId === "p1")).toBe(true);
    expect(engine.getBody("p1")!.vx).toBeGreaterThan(50);

    // Player 2 joins -> transitions immediately to live Best-of-3 countdown on shikiri-sen marks
    const p2Join = engine.addPlayer({ displayName: "Mochi" });
    expect(p2Join.ok).toBe(true);
    if (!p2Join.ok) return;
    expect(p2Join.seat).toBe("p2");
    expect(p2Join.startedMatch).toBe(true);
    expect(engine.status).toBe("playing");
    expect(engine.match.phase).toBe("countdown");
    expect(engine.getBody("p1")!.x).toBe(-START_OFFSET);
    expect(engine.getBody("p2")!.x).toBe(START_OFFSET);

    // 3rd player is rejected with room_full
    const third = engine.addPlayer({ displayName: "Spectator" });
    expect(third.ok).toBe(false);
    if (!third.ok) {
      expect(third.error.code).toBe("room_full");
    }

    // Inputs are locked during countdown
    engine.handleClientMessage("p1", {
      type: "pull",
      anchorOffset: { x: 0, y: 0 },
      pullVector: { x: 100, y: 0 },
    });
    expect(engine.getBody("p1")!.vx).toBe(0);

    // Finish countdown -> pulls and close-range throws now work
    stepEngineSeconds(engine, 0.35);
    expect(engine.match.phase).toBe("playing");
    engine.handleClientMessage("p1", {
      type: "pull",
      anchorOffset: { x: 0, y: 0 },
      pullVector: { x: 120, y: 0 },
    });
    expect(engine.getBody("p1")!.vx).toBeGreaterThan(100);

    // Move close and test authoritative online throw event + recoil
    engine.getBody("p1")!.x = -40;
    engine.getBody("p2")!.x = 40;
    engine.getBody("p1")!.vx = 0;
    engine.getBody("p2")!.vx = 0;
    engine.getBody("p1")!.stamina = 1;
    engine.handleClientMessage("p1", {
      type: "throw",
      targetId: "p2",
      anchorOffset: { x: 0, y: 0 },
      pullVector: { x: 120, y: 0 },
    });
    const throwStep = engine.step();
    expect(
      throwStep.events.some(
        (e) => e.kind === "throw" && e.throwerId === "p1" && e.targetId === "p2" && !e.slipped,
      ),
    ).toBe(true);
    expect(engine.getBody("p2")!.vx).toBeGreaterThan(200);
    expect(engine.getBody("p1")!.vx).toBeLessThan(0);
  });

  it("completes a Best-of-3 match, handles 2-player rematch handshake, and reports disconnects", () => {
    const engine = new RoomEngine("SUMO", {
      roundsToWin: 2,
      countdownSeconds: 0,
      roundOverSeconds: 0.2,
    });

    engine.addPlayer({ displayName: "P1" });
    engine.addPlayer({ displayName: "P2" });
    expect(engine.match.phase).toBe("playing");

    // Round 1 -> p1 wins
    engine.getBody("p2")!.x = RING_RADIUS + 15;
    engine.step();
    expect(engine.match.scores).toEqual({ p1: 1, p2: 0 });
    stepEngineSeconds(engine, 0.25);

    // Round 2 -> p1 wins match 2-0
    engine.getBody("p2")!.x = RING_RADIUS + 15;
    const finalTick = engine.step();
    expect(finalTick.matchFinished).toBe(true);
    expect(finalTick.matchWinnerSeat).toBe("p1");
    expect(engine.match.phase).toBe("match_over");

    // First player requests rematch -> waits for opponent
    const vote1 = engine.handleClientMessage("p1", { type: "rematch" });
    expect(vote1.rematchStarted).toBeFalsy();
    expect(engine.players.p1?.wantsRematch).toBe(true);

    // Second player requests rematch -> match resets immediately!
    const vote2 = engine.handleClientMessage("p2", { type: "rematch" });
    expect(vote2.rematchStarted).toBe(true);
    expect(engine.match.scores).toEqual({ p1: 0, p2: 0 });
    expect(engine.match.phase).toBe("playing");

    // Opponent disconnects during live match -> opponent_left status
    const disc = engine.removePlayer("p2");
    expect(disc.status).toBe("opponent_left");
    expect(disc.reason).toBe("opponent_disconnected");
  });
});

describe("Worker GET /ws/room/:code route guards", () => {
  it("validates room code, WebSocket upgrade header, and ROOM binding", async () => {
    const badCode = await app.request("/ws/room/123", {}, {} as WorkerBindings);
    expect(badCode.status).toBe(400);

    const noUpgrade = await app.request("/ws/room/YOKO", {}, {} as WorkerBindings);
    expect(noUpgrade.status).toBe(426);

    const noBinding = await app.request(
      "/ws/room/YOKO",
      { headers: { Upgrade: "websocket" } },
      {} as WorkerBindings,
    );
    expect(noBinding.status).toBe(503);
  });
});
