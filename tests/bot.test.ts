import { describe, expect, it } from "vitest";
import {
  createBotState,
  createSeededRng,
  stepBot,
  stepMatchBot,
  type BotDifficulty,
} from "../src/shared/bot";
import { RING_RADIUS } from "../src/shared/constants";
import {
  MATCH_OPPONENT_ID,
  MATCH_PLAYER_ID,
  createMatchState,
  createMatchWorld,
  stepMatch,
} from "../src/shared/match";
import { findBody, stepWorld } from "../src/shared/physics";

function simulateDuelRound(
  diffA: BotDifficulty,
  diffB: BotDifficulty,
  seed: number,
  maxSeconds: number = 14,
): "a" | "b" | "draw" {
  const world = createMatchWorld({ p1Id: "a", p2Id: "b" });
  const botA = createBotState({
    difficulty: diffA,
    botId: "a",
    opponentId: "b",
    rng: createSeededRng(seed),
  });
  const botB = createBotState({
    difficulty: diffB,
    botId: "b",
    opponentId: "a",
    rng: createSeededRng(seed + 1009),
  });

  const dt = world.config.fixedDt;
  const maxTicks = Math.ceil(maxSeconds / dt);
  for (let tick = 0; tick < maxTicks; tick++) {
    stepBot(world, botA, dt);
    stepBot(world, botB, dt);
    stepWorld(world, dt);

    const aOut = findBody(world, "a")!.outOfRing;
    const bOut = findBody(world, "b")!.outOfRing;
    if (aOut && bOut) return "draw";
    if (aOut) return "b";
    if (bOut) return "a";
  }

  // Tie-break by who is closer to the center if time expires.
  const a = findBody(world, "a")!;
  const b = findBody(world, "b")!;
  const distA = Math.hypot(a.x, a.y);
  const distB = Math.hypot(b.x, b.y);
  return distA < distB ? "a" : "b";
}

describe("Physics-driven CPU wrestler AI", () => {
  it("respects match countdown lock and only acts once playing", () => {
    const match = createMatchState({ countdownSeconds: 0.5 });
    const bot = createBotState({
      difficulty: "hard",
      botId: MATCH_OPPONENT_ID,
      opponentId: MATCH_PLAYER_ID,
      rng: createSeededRng(7),
    });

    const dt = match.world.config.fixedDt;
    // Step during countdown
    for (let i = 0; i < 20; i++) {
      const res = stepMatchBot(match, bot, dt);
      expect(res.action).toBe("idle");
      stepMatch(match, dt);
    }

    const cpuDuringCountdown = findBody(match.world, MATCH_OPPONENT_ID)!;
    expect(cpuDuringCountdown.vx).toBe(0);
    expect(cpuDuringCountdown.vy).toBe(0);
    expect(cpuDuringCountdown.stamina).toBe(1);

    // Finish countdown and step into playing -> bot should launch an attack
    let acted = false;
    for (let i = 0; i < 60; i++) {
      const res = stepMatchBot(match, bot, dt);
      if (res.action !== "idle") {
        acted = true;
      }
      stepMatch(match, dt);
    }
    expect(acted).toBe(true);
    expect(Math.hypot(cpuDuringCountdown.vx, cpuDuringCountdown.vy)).toBeGreaterThan(20);
  });

  it("strictly obeys stamina and dash cooldown rules via applyPull", () => {
    const world = createMatchWorld({ p1Id: "player", p2Id: "cpu" });
    const cpu = findBody(world, "cpu")!;
    cpu.stamina = 0.1; // Below dashStaminaCost (0.35)
    cpu.dashCooldown = 0.25;

    const bot = createBotState({
      difficulty: "hard",
      botId: "cpu",
      opponentId: "player",
      rng: createSeededRng(11),
    });
    bot.decisionTimer = 0;

    const blocked = stepBot(world, bot, world.config.fixedDt);
    expect(blocked.action).toBe("idle");
    expect(cpu.vx).toBe(0);
    expect(cpu.vy).toBe(0);

    // Once stamina and cooldown are available, dash consumes proportional stamina and sets cooldown
    cpu.stamina = 1;
    cpu.dashCooldown = 0;
    const attack = stepBot(world, bot, world.config.fixedDt);
    expect(attack.action).toBe("attack");
    expect(attack.pullResult?.applied).toBe(true);
    expect(cpu.stamina).toBeCloseTo(1 - attack.pullResult!.staminaCost, 5);
    expect(cpu.dashCooldown).toBeCloseTo(world.config.dashCooldownSeconds, 5);
  });

  it("recovers inward when pushed near the ring boundary", () => {
    const world = createMatchWorld({ p1Id: "player", p2Id: "cpu" });
    const player = findBody(world, "player")!;
    const cpu = findBody(world, "cpu")!;

    player.x = -40;
    player.y = 0;
    cpu.x = RING_RADIUS - 28;
    cpu.y = 0;
    cpu.vx = 95; // Drifting outward toward ring-out!
    cpu.vy = 0;

    const bot = createBotState({
      difficulty: "medium",
      botId: "cpu",
      opponentId: "player",
      rng: createSeededRng(99),
    });
    bot.decisionTimer = 0;

    let recovered = false;
    const dt = world.config.fixedDt;
    for (let i = 0; i < 60; i++) {
      const res = stepBot(world, bot, dt);
      if (res.action === "recover") {
        recovered = true;
      }
      stepWorld(world, dt);
    }

    expect(recovered).toBe(true);
    expect(cpu.outOfRing).toBe(false);
    expect(Math.hypot(cpu.x, cpu.y)).toBeLessThan(RING_RADIUS - 35);
  });

  it("executes a close-range throw when opponent is within throwReach", () => {
    const world = createMatchWorld({ p1Id: "player", p2Id: "cpu" });
    const player = findBody(world, "player")!;
    const cpu = findBody(world, "cpu")!;

    // Place player near the outer ring and CPU right inside throw reach
    cpu.x = 60;
    cpu.y = 0;
    player.x = 142; // center dist = 82 -> gap = 82 - 72 = 10 <= throwReach (28)
    player.y = 12;

    const bot = createBotState({
      difficulty: "hard",
      botId: "cpu",
      opponentId: "player",
      rng: createSeededRng(5),
    });
    bot.decisionTimer = 0;

    let threw = false;
    const dt = world.config.fixedDt;
    for (let i = 0; i < 60; i++) {
      const res = stepBot(world, bot, dt);
      if (res.action === "throw" && res.throwResult?.applied) {
        threw = true;
        break;
      }
      stepWorld(world, dt);
      if (player.outOfRing) break;
    }

    expect(threw).toBe(true);
    expect(Math.hypot(player.vx, player.vy)).toBeGreaterThan(150);
  });

  it("is 100% deterministic when supplied with a seeded RNG", () => {
    const run = () => {
      const world = createMatchWorld({ p1Id: "a", p2Id: "b" });
      const botA = createBotState({
        difficulty: "medium",
        botId: "a",
        opponentId: "b",
        rng: createSeededRng(12345),
      });
      const botB = createBotState({
        difficulty: "hard",
        botId: "b",
        opponentId: "a",
        rng: createSeededRng(67890),
      });
      const dt = world.config.fixedDt;
      for (let i = 0; i < 180; i++) {
        stepBot(world, botA, dt);
        stepBot(world, botB, dt);
        stepWorld(world, dt);
      }
      return world.bodies.map((b) => ({
        x: b.x,
        y: b.y,
        vx: b.vx,
        vy: b.vy,
        angle: b.angle,
      }));
    };

    expect(run()).toEqual(run());
  });

  it("scales difficulty so Hard outperforms Easy across simulated bouts", () => {
    let hardWins = 0;
    let easyWins = 0;
    const rounds = 9;

    for (let i = 0; i < rounds; i++) {
      const winner = simulateDuelRound("hard", "easy", 100 + i * 37);
      if (winner === "a") hardWins += 1;
      else if (winner === "b") easyWins += 1;
    }

    expect(hardWins).toBeGreaterThan(easyWins);
  });
});
