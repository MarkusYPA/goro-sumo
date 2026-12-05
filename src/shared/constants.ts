export const APP_NAME = "Sumo Superdash";
export const APP_VERSION = "0.1.0";

/** Logical arena coordinates (unit-agnostic, scaled cleanly to canvas). */
export const ARENA_SIZE = 600;
export const RING_RADIUS = 230;
export const WRESTLER_RADIUS = 36;
export const START_OFFSET = 92;

export type DbHealthStatus = "ok" | "unconfigured" | "error";

export interface HealthResponse {
  ok: boolean;
  app: string;
  version: string;
  env: string;
  db: {
    status: DbHealthStatus;
    schemaVersion: string | null;
  };
  timestamp: string;
}
