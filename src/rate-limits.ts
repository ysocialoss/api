import type { Request, RequestHandler } from "express";
import ipaddr from "ipaddr.js";
import type { QueryConfig } from "pg";
import { AuthError } from "./auth/provider.ts";
import { env } from "./config.ts";
import { pool } from "./db/index.ts";

const minute = 60_000;
const hour = 60 * minute;

type Policy = { limit: number; windowMs: number; code?: string };

// Fixed windows counted in the rate_limits table, so every replica sees the same totals.
// Starting points: tune them from the rate_limited log events.
export const policies = {
  ip: { limit: env.RATE_LIMIT_IP_PER_MINUTE, windowMs: minute },
  contact: { limit: 3, windowMs: 10 * minute, code: "contact_rate_limited" },
  public_report: { limit: 5, windowMs: 10 * minute, code: "report_rate_limited" },
  translate: { limit: 40, windowMs: 10 * minute, code: "translate_limit" },
  post_create: { limit: 30, windowMs: 10 * minute },
  post_edit: { limit: 60, windowMs: 10 * minute },
  reaction: { limit: 300, windowMs: 10 * minute },
  follow: { limit: 100, windowMs: hour },
  dm_message: { limit: 120, windowMs: minute },
  dm_conversation: { limit: 30, windowMs: hour },
  upload: { limit: 60, windowMs: hour },
  search: { limit: 60, windowMs: minute },
  song_search: { limit: 150, windowMs: 10 * minute, code: "song_search_limit" },
  profile_update: { limit: 30, windowMs: hour },
  invite: { limit: 10, windowMs: hour },
  invite_redeem_ip: { limit: 10, windowMs: hour },
  connect: { limit: 20, windowMs: hour },
  appeal: { limit: 5, windowMs: 24 * hour },
  voice_state: { limit: 120, windowMs: minute },
} satisfies Record<string, Policy>;

export type PolicyName = keyof typeof policies;

export class RateLimitError extends AuthError {
  readonly retryAfterSeconds: number;
  readonly limit: number;
  readonly windowSeconds: number;
  constructor(code: string, retryAfterSeconds: number, limit: number, windowSeconds: number) {
    super(429, code);
    this.retryAfterSeconds = retryAfterSeconds;
    this.limit = limit;
    this.windowSeconds = windowSeconds;
  }
}

const consumeSql = `INSERT INTO rate_limits (key, window_start, hits) VALUES ($1, $2, 1)
  ON CONFLICT (key) DO UPDATE SET
    hits = CASE WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.hits + 1 ELSE 1 END,
    window_start = excluded.window_start
  RETURNING hits`;

// Counts one hit for subject under the policy and throws RateLimitError once the window is full.
// A failing or slow counter query lets the request through: limits must not turn into an outage.
export async function consume(name: PolicyName, subject: string, now = Date.now()) {
  if (!env.RATE_LIMITS_ENABLED) return;
  const policy: Policy = policies[name];
  const windowStart = Math.floor(now / policy.windowMs) * policy.windowMs;
  let hits: number;
  try {
    // pg supports per-query timeouts, but @types/pg only declares the client option.
    const query: QueryConfig & { query_timeout: number } = {
      text: consumeSql,
      values: [`${name}:${subject}`, new Date(windowStart)],
      query_timeout: 500,
    };
    const { rows } = await pool.query<{ hits: number }>(query);
    hits = rows[0]?.hits ?? 0;
  } catch {
    console.error({ event: "rate_limit_unavailable", policy: name });
    return;
  }
  if (hits <= policy.limit) return;
  console.warn({ event: "rate_limited", policy: name });
  throw new RateLimitError(
    policy.code ?? "rate_limited",
    Math.max(1, Math.ceil((windowStart + policy.windowMs - now) / 1000)),
    policy.limit,
    policy.windowMs / 1000,
  );
}

// IPv6 clients usually control a whole /64, so they share one counter.
export function clientKey(req: Pick<Request, "ip">) {
  const ip = req.ip;
  if (!ip) return "unknown";
  try {
    const address = ipaddr.process(ip);
    if (address.kind() === "ipv4") return address.toString();
    return `${(address as ipaddr.IPv6).parts.slice(0, 4).map((part) => part.toString(16)).join(":")}::/64`;
  } catch {
    return ip;
  }
}

export const limitUser = (name: PolicyName, userId: string) => consume(name, userId);
export const limitIp = (name: PolicyName, req: Pick<Request, "ip">) => consume(name, clientKey(req));

export const ipBaseline: RequestHandler = async (req, _res, next) => {
  await limitIp("ip", req);
  next();
};
