import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { WebSocket } from "ws";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

config({ path: new URL("../.env", import.meta.url), quiet: true });

const appRedirect = "ysocial://auth/callback";

test("native apps sign in through a one-time code and use the session as a bearer token", async (t) => {
  const connection = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
  });
  const name = `ysocial_app_login_test_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  let database;
  let server;
  let stopEvents;
  let transport;
  const sockets = [];
  try {
    await connection.query(`CREATE DATABASE ${name}`);
    Object.assign(process.env, {
      DATABASE_URL: url.href,
      NODE_ENV: "development",
      ADMIN_ORIGIN: "http://localhost:3200",
      SESSION_ENCRYPTION_KEY: "b".repeat(64),
      APP_REDIRECT_URIS: `${appRedirect}, ysocial-dev://auth/callback`,
    });
    database = await import("../src/db/index.ts");
    const { app } = await import("../src/app.ts");
    const { env } = await import("../src/config.ts");
    const { startLiveEvents } = await import("../src/live-events.ts");
    const { attachDmSocket } = await import("../src/dm-socket.ts");
    await migrate(database.db, {
      migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)),
    });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    transport = attachDmSocket(server);
    const listening = Promise.withResolvers();
    stopEvents = startLiveEvents({
      ...transport,
      setListening(ready) {
        transport.setListening(ready);
        if (ready) listening.resolve();
      },
    });
    await listening.promise;

    const fetchHttp = globalThis.fetch;
    const tokenEndpoint = "https://provider.test/token";
    const jwksEndpoint = "https://provider.test/jwks";
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const jwk = await exportJWK(publicKey);
    let loginNonce;
    t.mock.method(globalThis, "fetch", async (input, options) => {
      if (String(input) === env.CNS_DISCOVERY_URL)
        return Response.json({
          issuer: "https://test.invalid",
          token_endpoint: tokenEndpoint,
          jwks_uri: jwksEndpoint,
        });
      if (String(input) === jwksEndpoint) return Response.json({ keys: [jwk] });
      if (String(input) === tokenEndpoint) {
        const body = JSON.parse(options.body);
        if (body.code !== "app-login")
          return new Response(null, { status: 400 });
        assert.equal(body.redirect_uri, env.APP_ORIGIN + "/auth/callback");
        const idToken = await new SignJWT({
          nonce: loginNonce,
          preferred_username: "app_user",
        })
          .setProtectedHeader({ alg: "RS256" })
          .setIssuer("https://test.invalid")
          .setAudience(env.CNS_CLIENT_ID)
          .setSubject("app_user")
          .setIssuedAt()
          .setExpirationTime("5m")
          .sign(privateKey);
        return Response.json({
          access_token: "test-access",
          refresh_token: "test-refresh",
          token_type: "Bearer",
          expires_in: 3600,
          id_token: idToken,
        });
      }
      if (String(input).endsWith("/api/auth/logout"))
        return new Response(null, { status: 204 });
      return fetchHttp(input, options);
    });

    const pkce = () => {
      const verifier = randomBytes(32).toString("base64url");
      return {
        verifier,
        challenge: createHash("sha256").update(verifier).digest("base64url"),
      };
    };
    // Runs login + callback and returns the callback's redirect target.
    async function signIn(query, providerCode = "app-login") {
      const login = await fetch(`${base}/auth/login${query}`, {
        redirect: "manual",
      });
      assert.equal(login.status, 302);
      const params = new URL(login.headers.get("location")).searchParams;
      loginNonce = params.get("nonce");
      return fetch(
        `${base}/auth/callback?state=${params.get("state")}&code=${providerCode}`,
        {
          headers: { Cookie: login.headers.get("set-cookie").split(";")[0] },
          redirect: "manual",
        },
      );
    }
    const appQuery = (challenge, redirect = appRedirect) =>
      `?app_redirect=${encodeURIComponent(redirect)}&code_challenge=${challenge}`;
    const exchange = (code, codeVerifier) =>
      fetch(`${base}/auth/app/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, codeVerifier }),
      });
    async function appCode(challenge) {
      const callback = await signIn(appQuery(challenge));
      assert.equal(callback.status, 302);
      assert.equal(
        callback.headers
          .getSetCookie()
          .some((cookie) => cookie.startsWith("session=")),
        false,
      );
      const target = new URL(callback.headers.get("location"));
      assert.equal(
        `${target.protocol}//${target.host}${target.pathname}`,
        appRedirect,
      );
      return target.searchParams;
    }

    // Unregistered redirects, malformed challenges and admin app logins are refused.
    for (const path of [
      `/auth/login${appQuery(pkce().challenge, "https://evil.example/callback")}`,
      `/auth/login${appQuery("short")}`,
      `/auth/login?app_redirect=${encodeURIComponent(appRedirect)}`,
      `/auth/admin/login${appQuery(pkce().challenge)}`,
    ]) {
      const response = await fetch(base + path, { redirect: "manual" });
      assert.equal(response.status, 400, path);
      assert.deepEqual(await response.json(), { error: "invalid_app_login" });
    }

    // Provider failures go back to the app.
    const failed = await signIn(appQuery(pkce().challenge), "unused");
    assert.equal(
      failed.headers.get("location"),
      `${appRedirect}?error=login_failed`,
    );

    // A wrong verifier burns the code and its session.
    const burned = pkce();
    const burnedCode = (await appCode(burned.challenge)).get("code");
    const sessionsBefore = (
      await database.pool.query("SELECT count(*)::int AS n FROM auth_sessions")
    ).rows[0].n;
    assert.equal((await exchange(burnedCode, pkce().verifier)).status, 400);
    assert.equal((await exchange(burnedCode, burned.verifier)).status, 400);
    assert.equal(
      (
        await database.pool.query(
          "SELECT count(*)::int AS n FROM auth_sessions",
        )
      ).rows[0].n,
      sessionsBefore - 1,
    );

    // The right verifier returns the session token once.
    const login = pkce();
    const params = await appCode(login.challenge);
    assert.equal(params.get("onboarding"), "1");
    const exchanged = await exchange(params.get("code"), login.verifier);
    assert.equal(exchanged.status, 200);
    const { token, expiresAt } = await exchanged.json();
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.ok(new Date(expiresAt).getTime() > Date.now() + 29 * 86400000);
    const replay = await exchange(params.get("code"), login.verifier);
    assert.deepEqual(
      [replay.status, await replay.json()],
      [400, { error: "invalid_login_code" }],
    );

    // The token works as a bearer token, writes included, without an Origin header.
    const bearer = { Authorization: `Bearer ${token}` };
    const me = await fetch(`${base}/auth/me`, { headers: bearer }).then(
      (response) => response.json(),
    );
    assert.equal(me.authenticated, true);
    assert.equal(me.needsOnboarding, true);
    const onboard = await fetch(`${base}/auth/profile`, {
      method: "POST",
      headers: { ...bearer, "Content-Type": "application/json" },
      body: JSON.stringify({
        handle: "app_user",
        acceptTerms: true,
        ageConfirmed: true,
      }),
    });
    assert.equal(onboard.status, 201);
    const { user } = await onboard.json();
    const onboarded = await fetch(`${base}/auth/me`, { headers: bearer }).then(
      (response) => response.json(),
    );
    assert.equal(onboarded.user.handle, "app_user");

    // With an Authorization header present, the cookie is ignored: a page can't pair a junk
    // header (to skip the Origin check) with the victim's cookie.
    const web = await signIn("");
    assert.equal(web.headers.get("location"), "/");
    const webCookie = web.headers
      .getSetCookie()
      .find((cookie) => cookie.startsWith("session="))
      .split(";")[0];
    const terms = (headers) =>
      fetch(`${base}/auth/terms`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          version: onboarded.termsVersion,
          acceptTerms: true,
          ageConfirmed: true,
        }),
      });
    assert.equal((await terms({ Cookie: webCookie })).status, 403);
    assert.equal(
      (await terms({ Cookie: webCookie, Authorization: "Bearer junk" })).status,
      401,
    );
    assert.equal(
      (await terms({ Cookie: webCookie, Authorization: "Basic junk" })).status,
      403,
    );
    assert.equal(
      (await terms({ Cookie: webCookie, Origin: env.APP_ORIGIN })).status,
      204,
    );
    assert.equal((await terms(bearer)).status, 204);

    await database.pool.query(
      "UPDATE users SET approved_at = now(), role = 'admin' WHERE handle = 'app_user'",
    );
    const staff = (headers) =>
      fetch(`${base}/api/admin/session`, { headers }).then(
        (response) => response.status,
      );
    assert.equal(await staff({ Cookie: webCookie }), 204);
    assert.equal(await staff(bearer), 401);
    assert.equal(await staff({ ...bearer, Cookie: webCookie }), 401);
    const upgrade = (headers) =>
      new Promise((resolve) => {
        const socket = new WebSocket(`${base.replace("http", "ws")}/api/dms/live`, {
          headers,
        });
        sockets.push(socket);
        socket.once("open", () => resolve("open"));
        socket.once("unexpected-response", (_request, response) =>
          resolve(response.statusCode),
        );
        socket.once("error", () => {});
      });
    assert.equal(await upgrade(bearer), "open");
    assert.equal(await upgrade({ Cookie: webCookie }), 403);
    assert.equal(
      await upgrade({ Cookie: webCookie, Origin: env.APP_ORIGIN }),
      "open",
    );
    assert.equal(
      await upgrade({ Cookie: webCookie, Authorization: "Bearer junk" }),
      403,
    );
    assert.equal(
      await upgrade({ Cookie: webCookie, Authorization: "Basic junk" }),
      403,
    );

    // An app login doesn't sign the browser out.
    assert.equal(
      (
        await fetch(`${base}/auth/me`, { headers: { Cookie: webCookie } }).then(
          (r) => r.json(),
        )
      ).authenticated,
      true,
    );

    // Bearer logout ends only the app session.
    assert.equal(
      (await fetch(`${base}/auth/logout`, { method: "POST", headers: bearer }))
        .status,
      204,
    );
    assert.equal(
      (
        await fetch(`${base}/auth/me`, { headers: bearer }).then((r) =>
          r.json(),
        )
      ).authenticated,
      false,
    );
    assert.equal(
      (
        await fetch(`${base}/auth/me`, { headers: { Cookie: webCookie } }).then(
          (r) => r.json(),
        )
      ).authenticated,
      true,
    );
  } finally {
    for (const socket of sockets) socket.terminate();
    stopEvents?.();
    transport?.stop();
    if (server) await new Promise((resolve) => server.close(resolve));
    if (database) await database.pool.end();
    await connection.query(`DROP DATABASE IF EXISTS ${name}`);
    await connection.end();
  }
});
