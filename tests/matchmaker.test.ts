import { describe, expect, it } from "vitest";
import { createSeededRng } from "../src/shared/bot";
import {
  MatchmakerRegistry,
  type AllocateRoomResult,
  type MatchmakerStatus,
} from "../src/shared/matchmaker";
import { app, type WorkerBindings } from "../src/worker/index";

describe("MatchmakerRegistry pairing, isolation, cap, and TTL", () => {
  it("pairs two Quick Match players into the same public room and starts a new room for the third", () => {
    const rng = createSeededRng(10);
    const reg = new MatchmakerRegistry({ maxRooms: 20 });

    const p1 = reg.allocateQuickMatch(1000, rng).result;
    expect(p1.ok).toBe(true);
    if (!p1.ok) return;
    expect(p1.matched).toBe(false);
    expect(p1.visibility).toBe("public");
    expect(p1.activeRooms).toBe(1);

    const p2 = reg.allocateQuickMatch(2000, rng).result;
    expect(p2.ok).toBe(true);
    if (!p2.ok) return;
    expect(p2.matched).toBe(true);
    expect(p2.code).toBe(p1.code);
    expect(p2.activeRooms).toBe(1);

    const p3 = reg.allocateQuickMatch(3000, rng).result;
    expect(p3.ok).toBe(true);
    if (!p3.ok) return;
    expect(p3.matched).toBe(false);
    expect(p3.code).not.toBe(p1.code);
    expect(p3.activeRooms).toBe(2);
  });

  it("keeps private rooms isolated from Quick Match pairing", () => {
    const rng = createSeededRng(20);
    const reg = new MatchmakerRegistry({ maxRooms: 20 });

    const priv = reg.allocatePrivateRoom(1000, rng).result;
    expect(priv.ok).toBe(true);
    if (!priv.ok) return;
    expect(priv.visibility).toBe("private");

    const qm = reg.allocateQuickMatch(2000, rng).result;
    expect(qm.ok).toBe(true);
    if (!qm.ok) return;
    expect(qm.matched).toBe(false);
    expect(qm.code).not.toBe(priv.code);
    expect(qm.activeRooms).toBe(2);
  });

  it("enforces the 20-room cap and frees slots on disconnect or TTL expiry", () => {
    const rng = createSeededRng(30);
    const reg = new MatchmakerRegistry({ maxRooms: 20, roomTtlMs: 120_000 });

    const codes: string[] = [];
    for (let i = 0; i < 20; i++) {
      const res = reg.allocatePrivateRoom(1000 + i * 10, rng).result;
      expect(res.ok).toBe(true);
      if (res.ok) codes.push(res.code);
    }

    // 21st room is rejected with rooms_full
    const blocked = reg.allocatePrivateRoom(2000, rng).result;
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.code).toBe("rooms_full");
      expect(blocked.activeRooms).toBe(20);
      expect(blocked.maxRooms).toBe(20);
    }

    // Reporting 0 players immediately frees a slot
    const released = reg.reportRoomState(codes[0], 0, 3000);
    expect(released.deletedCode).toBe(codes[0]);
    const afterRelease = reg.allocateQuickMatch(4000, rng).result;
    expect(afterRelease.ok).toBe(true);

    // Advancing past 2-minute TTL expires all untouched rooms
    const statusAfterTtl = reg.getStatus(200_000);
    expect(statusAfterTtl.activeRooms).toBe(0);
  });
});

describe("Worker /api/multiplayer/* routes", () => {
  it("delegates quick-match, private-room, and status to MATCHMAKER DO and returns 503 when full or unconfigured", async () => {
    // Unconfigured binding -> 503
    const unconf = await app.request(
      "/api/multiplayer/quick-match",
      { method: "POST" },
      {} as WorkerBindings,
    );
    expect(unconf.status).toBe(503);

    const reg = new MatchmakerRegistry({ maxRooms: 1 });
    const mockMatchmaker = {
      getByName() {
        return {
          async quickMatch() {
            return reg.allocateQuickMatch(Date.now()).result;
          },
          async createPrivateRoom() {
            return reg.allocatePrivateRoom(Date.now()).result;
          },
          async getStatus() {
            return reg.getStatus(Date.now());
          },
        };
      },
    } as unknown as WorkerBindings["MATCHMAKER"];

    const env = { APP_ENV: "preview", MATCHMAKER: mockMatchmaker } as WorkerBindings;

    // Create private room (fills the 1-room cap)
    const privRes = await app.request("/api/multiplayer/private-room", { method: "POST" }, env);
    expect(privRes.status).toBe(201);
    const privBody = (await privRes.json()) as AllocateRoomResult & { invitePath: string };
    expect(privBody.ok).toBe(true);
    if (privBody.ok) {
      expect(privBody.invitePath).toBe(`/?room=${privBody.code}`);
    }

    // Status reflects 1/1 active room
    const statusRes = await app.request("/api/multiplayer/status", {}, env);
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as MatchmakerStatus;
    expect(statusBody.activeRooms).toBe(1);
    expect(statusBody.maxRooms).toBe(1);

    // Quick match rejected with 503 because cap (1) is full
    const fullRes = await app.request("/api/multiplayer/quick-match", { method: "POST" }, env);
    expect(fullRes.status).toBe(503);
  });
});
