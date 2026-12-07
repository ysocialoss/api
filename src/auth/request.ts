import { readSession } from "./session.ts";
import type { Request } from "express";
import { env } from "../config.ts";
import { AuthError } from "./provider.ts";

export function cookie(req: Pick<Request, "headers">, key: string) {
  return (
    req.headers.cookie
      ?.split(";")
      .map((value) => value.trim())
      .find((value) => value.startsWith(`${key}=`))
      ?.slice(key.length + 1) ?? ""
  );
}

/**
 * The session token of a request. Native apps send it as `Authorization: Bearer <token>`
 * (see POST /auth/app/token); browsers send the `session` cookie. When an Authorization
 * header is present the cookie is never read, so a bearer request can't act with a cookie session.
 * `bearer: false` reads only the cookie (staff tools are browser-only).
 */
export function sessionToken(
  req: Pick<Request, "headers">,
  { bearer = true }: { bearer?: boolean } = {},
) {
  if (bearer && req.headers.authorization !== undefined) return bearerToken(req) ?? "";
  return cookie(req, "session");
}

function bearerToken(req: Pick<Request, "headers">) {
  const match = /^Bearer ([A-Za-z0-9_-]{1,256})$/.exec(req.headers.authorization ?? "");
  return match?.[1];
}

/**
 * CSRF check for app requests. Browsers must send the app's Origin. Requests with an
 * Authorization header are exempt: they authenticate with the bearer token only (see
 * sessionToken), which a cross-site page can neither read nor make a browser attach.
 */
export function requireOrigin(req: Request) {
  if (req.headers.authorization !== undefined) return;
  requireExactOrigin(req, env.APP_ORIGIN);
}

/** Origin check without the bearer exemption, for browser-only surfaces such as staff tools. */
export function requireExactOrigin(req: Pick<Request, "headers">, origin: string) {
  if (req.headers.origin !== origin)
    throw new AuthError(403, "invalid_origin");
}

type SessionOptions = { bearer?: boolean };

export async function readViewerId(req: Request): Promise<string | null> {
  const token = sessionToken(req);
  if (!token) return null;
  try {
    const session = await readSession(token);
    return session.kind === "authenticated" ? (session.user?.id ?? null) : null;
  } catch (error) {
    // Public posts remain readable during a temporary provider outage.
    if (error instanceof AuthError && error.status === 503) return null;
    throw error;
  }
}

// For managing your own profile: also open to accounts awaiting approval, so
// they can correct their personal data.
export async function requireProfileOwner(req: Request) {
  requireOrigin(req);
  const user = await requireSessionUser(req);
  if (user.bannedAt) throw new AuthError(403, "account_banned");
  return user;
}

export async function requireUser(req: Request) {
  requireOrigin(req);
  return requireApprovedUser(req);
}

export async function requireApprovedUser(req: Request, options?: SessionOptions) {
  const user = await requireSessionUser(req, options);
  if (user.bannedAt) throw new AuthError(403, "account_banned");
  if (!user.approvedAt) throw new AuthError(403, "approval_required");
  return user;
}

// Safe reads authenticate the session without requiring the Origin header
// that browsers omit on same-origin GET requests.
export async function requireSessionUser(req: Request, options?: SessionOptions) {
  const session = await readSession(sessionToken(req, options));
  if (session.kind === "anonymous")
    throw new AuthError(401, "sign_in_required");
  if (!session.user) throw new AuthError(403, "onboarding_required");
  return session.user;
}
