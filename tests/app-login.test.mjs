import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

config({ path: new URL("../.env", import.meta.url), quiet: true });

const redirectUri = "ysocial://auth/callback";
const verifierPair = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};

test("native apps sign in with a one-time code and PKCE, then use a bearer token", async (t) => {
  const connection = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const name = `ysocial_app_login_test_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  let database;
  let server;
  try {
    await connection.query(`CREATE DATABASE ${name}`);
    Object.assign(process.env, {
      DATABASE_URL: url.href,
      NODE_ENV: "development",
      SESSION_ENCRYPTION_KEY: "a".repeat(64),
      APP_REDIRECT_URIS: `${redirectUri}, https://app.test/callback`,
    });
    database = await import("../src/db/index.ts");
    const { app } = await import("../src/app.ts");
    const { env } = await import("../src/config.ts");
    await migrate(database.db, {
      migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)),
    });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;

    // Fake identity provider.
    const fetchHttp = globalThis.fetch;
    const tokenEndpoint = "https://provider.test/token";
    const jwksEndpoint = "https://provider.test/jwks";
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const jwk = await exportJWK(publicKey);
    let loginNonce;
    t.mock.method(globalThis, "fetch", async (input, options) => {
      if (String(input) === env.CNS_DISCOVERY_URL) return Response.json({
        issuer: "https://test.invalid", token_endpoint: tokenEndpoint, jwks_uri: jwksEndpoint,
      });
      if (String(input) === jwksEndpoint) return Response.json({ keys: [jwk] });
      if (String(input) === tokenEndpoint) {
        if (JSON.parse(options.body).code !== "app-login") return new Response(null, { status: 400 });
        const idToken = await new SignJWT({ nonce: loginNonce, preferred_username: "app_user" })
          .setProtectedHeader({ alg: "RS256" })
          .setIssuer("https://test.invalid").setAudience(env.CNS_CLIENT_ID)
          .setSubject("app_user").setIssuedAt().setExpirationTime("5m").sign(privateKey);
        return Response.json({
          access_token: "test-access", refresh_token: "test-refresh", token_type: "Bearer",
          expires_in: 3600, id_token: idToken,
        });
      }
      if (String(input).startsWith(env.CNS_API_ORIGIN)) return new Response(null, { status: 204 });
      return fetchHttp(input, options);
    });

    const login = (query) => fetch(`${base}/auth/login?${new URLSearchParams(query)}`, { redirect: "manual" });
    /** Runs the browser part of an app login and returns the redirect back to the app. */
    async function appLogin(challenge, providerCode = "app-login") {
      const started = await login({ app_redirect: redirectUri, code_challenge: challenge });
      assert.equal(started.status, 302);
      const authorise = new URL(started.headers.get("location"));
      // The provider still returns to the web origin; only the final redirect goes to the app.
      assert.equal(authorise.searchParams.get("redirect_uri"), env.APP_ORIGIN + "/auth/callback");
      loginNonce = authorise.searchParams.get("nonce");
      const callback = await fetch(
        `${base}/auth/callback?state=${authorise.searchParams.get("state")}&code=${providerCode}`,
        { headers: { Cookie: started.headers.get("set-cookie").split(";")[0] }, redirect: "manual" },
      );
      assert.equal(callback.status, 302);
      assert.ok(!callback.headers.getSetCookie().some((cookie) => cookie.startsWith("session=")));
      return new URL(callback.headers.get("location"));
    }
    const redeem = (code, codeVerifier) => fetch(base + "/auth/app/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, codeVerifier }),
    });

    // Only listed redirects, and only with a well-formed S256 challenge.
    const { challenge: anyChallenge } = verifierPair();
    for (const [query, error] of [
      [{ app_redirect: "evil://steal", code_challenge: anyChallenge }, "invalid_app_redirect"],
      [{ app_redirect: redirectUri }, "invalid_code_challenge"],
      [{ app_redirect: redirectUri, code_challenge: "short" }, "invalid_code_challenge"],
    ]) {
      const response = await login(query);
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { error });
    }
    const adminApp = await fetch(`${base}/auth/admin/login?app_redirect=${encodeURIComponent(redirectUri)}`, { redirect: "manual" });
    assert.notEqual(adminApp.status, 302);

    // Provider errors go back to the app.
    const failed = await appLogin(anyChallenge, "unused");
    assert.equal(`${failed.protocol}//${failed.host}${failed.pathname}`, redirectUri);
    assert.equal(failed.searchParams.get("error"), "login_failed");

    // A wrong verifier burns the code.
    const first = verifierPair();
    const burned = await appLogin(first.challenge);
    assert.equal(`${burned.protocol}//${burned.host}${burned.pathname}`, redirectUri);
    assert.equal(burned.searchParams.get("onboarding"), "1");
    const wrong = await redeem(burned.searchParams.get("code"), verifierPair().verifier);
    assert.equal(wrong.status, 400);
    assert.deepEqual(await wrong.json(), { error: "invalid_login_code" });
    assert.equal((await redeem(burned.searchParams.get("code"), first.verifier)).status, 400);

    // Expired codes don't redeem.
    const late = verifierPair();
    const expired = await appLogin(late.challenge);
    await database.pool.query("UPDATE app_login_codes SET expires_at = now() - interval '1 second'");
    assert.equal((await redeem(expired.searchParams.get("code"), late.verifier)).status, 400);

    // The right verifier gets a token, once.
    const pair = verifierPair();
    const redirect = await appLogin(pair.challenge);
    const redeemed = await redeem(redirect.searchParams.get("code"), pair.verifier);
    assert.equal(redeemed.status, 200);
    const { token, expiresAt } = await redeemed.json();
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.ok(Date.parse(expiresAt) > Date.now() + 29 * 86400000);
    assert.equal((await redeem(redirect.searchParams.get("code"), pair.verifier)).status, 400);
    const { rows: [{ count }] } = await database.pool.query("SELECT count(*)::int AS count FROM app_login_codes");
    assert.equal(count, 0);

    const bearer = { Authorization: `Bearer ${token}` };
    const me = (headers) => fetch(base + "/auth/me", { headers }).then((response) => response.json());
    const onboardingSession = await me(bearer);
    assert.equal(onboardingSession.authenticated, true);
    assert.equal(onboardingSession.needsOnboarding, true);
    assert.equal(onboardingSession.suggestedHandle, "app_user");

    // Bearer writes need no Origin header.
    const onboarded = await fetch(base + "/auth/profile", {
      method: "POST",
      headers: { ...bearer, "Content-Type": "application/json" },
      body: JSON.stringify({ handle: "app_user", acceptTerms: true, ageConfirmed: true }),
    });
    assert.equal(onboarded.status, 201);
    const active = await me(bearer);
    assert.equal(active.needsOnboarding, false);
    assert.equal(active.user.handle, "app_user");
    const relogin = await appLogin(verifierPair().challenge);
    assert.equal(relogin.searchParams.get("onboarding"), null);

    // Cookies still need the Origin, and are ignored when an Authorization header is present.
    const cookie = { Cookie: `session=${token}` };
    const navigation = (headers) => fetch(base + "/auth/navigation", {
      method: "PUT",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ userId: active.user.id, items: null }),
    });
    assert.equal((await navigation(cookie)).status, 403);
    assert.equal((await navigation({ ...cookie, Origin: env.APP_ORIGIN })).status, 204);
    assert.equal((await navigation(bearer)).status, 204);
    assert.equal((await navigation({ ...cookie, Authorization: "Bearer wrong" })).status, 401);
    assert.equal((await me({ ...cookie, Authorization: "Basic abc" })).authenticated, false);

    // Staff tools stay cookie-only.
    await database.pool.query("UPDATE users SET role = 'admin', approved_at = now() WHERE id = $1", [active.user.id]);
    assert.equal((await fetch(base + "/api/admin/session", { headers: bearer })).status, 401);
    assert.equal((await fetch(base + "/api/admin/session", { headers: cookie })).status, 204);

    // Logout with the bearer token ends that session.
    const logout = await fetch(base + "/auth/logout", { method: "POST", headers: bearer });
    assert.equal(logout.status, 204);
    assert.equal((await me(bearer)).authenticated, false);
  } finally {
    server?.close();
    await database?.pool.end();
    await connection.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await connection.end();
  }
});
