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

const bearer = /^Bearer ([A-Za-z0-9_-]{1,256})$/;

/**
 * The session token of a request. Native apps send `Authorization: Bearer <token>`,
 * browsers send the `session` cookie. When an Authorization header is
 * present the cookie is never used.
 * Staff routes pass `allowBearer: false`: admin stays browser-only.
 */
export function sessionToken(
  req: Pick<Request, "headers">,
  { allowBearer = true } = {},
) {
  const authorization = req.headers.authorization;
  if (authorization === undefined) return cookie(req, "session");
  return allowBearer ? (bearer.exec(authorization)?.[1] ?? "") : "";
}

export function hasBearer(req: Pick<Request, "headers">) {
  return bearer.test(req.headers.authorization ?? "");
}

export function requireOrigin(req: Request, origin = env.APP_ORIGIN) {
  // Browsers never attach a bearer token on their own, so it can't be used cross-site (no CSRF).
  if (origin === env.APP_ORIGIN && hasBearer(req)) return;
  if (req.headers.origin !== origin) throw new AuthError(403, "invalid_origin");
}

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

export async function requireApprovedUser(
  req: Request,
  options?: { allowBearer?: boolean },
) {
  const user = await requireSessionUser(req, options);
  if (user.bannedAt) throw new AuthError(403, "account_banned");
  if (!user.approvedAt) throw new AuthError(403, "approval_required");
  return user;
}

// Safe reads authenticate the session without requiring the Origin header
// that browsers omit on same-origin GET requests.
export async function requireSessionUser(
  req: Request,
  options?: { allowBearer?: boolean },
) {
  const session = await readSession(sessionToken(req, options));
  if (session.kind === "anonymous")
    throw new AuthError(401, "sign_in_required");
  if (!session.user) throw new AuthError(403, "onboarding_required");
  return session.user;
}
