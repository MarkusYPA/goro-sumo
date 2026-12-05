import { Hono } from "hono";
import { APP_NAME, APP_VERSION, type HealthResponse } from "../shared/constants";

export type AppEnv = {
  Bindings: Env;
};

export const app = new Hono<AppEnv>();

app.get("/api/health", (c) => {
  const payload: HealthResponse = {
    ok: true,
    app: APP_NAME,
    version: APP_VERSION,
    timestamp: new Date().toISOString(),
  };
  return c.json(payload);
});

export default app;
