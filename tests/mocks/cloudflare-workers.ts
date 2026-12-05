/**
 * Minimal Node-side shim for `cloudflare:workers` so Vitest can import Worker modules cleanly.
 */
export class DurableObject<TEnv = unknown> {
  protected readonly ctx: unknown;
  protected readonly env: TEnv;

  constructor(ctx: unknown, env: TEnv) {
    this.ctx = ctx;
    this.env = env;
  }
}
