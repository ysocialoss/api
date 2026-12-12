import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { config } from "dotenv";
import pg from "pg";
import { migrate } from "drizzle-orm/node-postgres/migrator";

config({ path: new URL("../.env", import.meta.url), quiet: true });

// A stand-in for the LiveKit server API (Twirp over HTTP). Rooms hold identities.
function fakeLiveKit() {
  const rooms = new Map();
  const calls = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const input = body ? JSON.parse(body) : {};
    const method = req.url.split("/").pop();
    calls.push({ method, input });
    res.setHeader("Content-Type", "application/json");
    if (method === "ListParticipants") {
      const people = rooms.get(input.room);
      if (!people) {
        res.statusCode = 404;
        res.end(JSON.stringify({ code: "not_found", msg: "room not found" }));
        return;
      }
      res.end(JSON.stringify({ participants: [...people].map((identity) => ({ identity })) }));
      return;
    }
    if (method === "DeleteRoom") rooms.delete(input.room);
    if (method === "RemoveParticipant") rooms.get(input.room)?.delete(input.identity);
    res.end("{}");
  });
  return { server, rooms, calls };
}

test("voice chat posts: audiences, tokens, host controls and webhooks", async () => {
  const livekit = fakeLiveKit();
  livekit.server.listen(0, "127.0.0.1");
  await once(livekit.server, "listening");
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const name = `ysocial_voice_chats_test_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  let pool, server;
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    Object.assign(process.env, {
      DATABASE_URL: url.href,
      NODE_ENV: "test",
      LIVEKIT_URL: `ws://127.0.0.1:${livekit.server.address().port}`,
      LIVEKIT_API_URL: "",
      LIVEKIT_API_KEY: "testkey",
      LIVEKIT_API_SECRET: "test-secret-test-secret-test-secret-42",
      VOICE_CHAT_MAX_PARTICIPANTS: "3",
      ADMIN_ORIGIN: "http://localhost:3200",
    });
    const { app } = await import("../src/app.ts");
    const database = await import("../src/db/index.ts");
    pool = database.pool;
    await migrate(database.db, {
      migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)),
    });
    const { env } = await import("../src/config.ts");
    const { hash } = await import("../src/auth/secrets.ts");
    async function account(handle) {
      const { rows: [user] } = await pool.query(
        "INSERT INTO users (handle, display_name, approved_at) VALUES ($1, $1, now()) RETURNING id, handle",
        [handle],
      );
      const { rows: [identity] } = await pool.query(
        "INSERT INTO auth_identities (issuer, subject, user_id) VALUES ('https://test.invalid', $1, $2) RETURNING id",
        [handle, user.id],
      );
      const token = randomUUID();
      await pool.query(
        "INSERT INTO auth_sessions (token_hash, identity_id, encrypted_tokens, refresh_after, expires_at) VALUES ($1, $2, 'unused', now() + interval '1 day', now() + interval '2 days')",
        [hash(token), identity.id],
      );
      return { ...user, token };
    }
    const host = await account("vc_host"),
      friend = await account("vc_friend"),
      invitee = await account("vc_invitee"),
      stranger = await account("vc_stranger");
    const follow = (a, b) =>
      pool.query("INSERT INTO user_follows (follower_id, following_id) VALUES ($1, $2)", [a.id, b.id]);
    await follow(host, friend);
    await follow(friend, host);
    // One-way follow: not a friend.
    await follow(stranger, host);

    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const request = (path, { user, method = "GET", body, headers } = {}) =>
      fetch(base + path, {
        method,
        headers: {
          Origin: env.APP_ORIGIN,
          ...(user ? { Cookie: `session=${user.token}` } : {}),
          "Content-Type": "application/json",
          ...headers,
        },
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      });
    async function expect(path, options, status = 200) {
      const response = await request(path, options);
      assert.equal(response.status, status, `${options?.method ?? "GET"} ${path}: ${await response.clone().text()}`);
      return status === 204 ? null : response.json();
    }
    const startChat = async (user, content, voiceChat, status = 201) =>
      (await expect("/api/posts", { user, method: "POST", body: { content, voiceChat } }, status))?.post;
    const feedIds = async (user) => (await expect("/api/posts", { user })).posts.map((post) => post.id);

    // A voice chat needs a title and nothing else.
    await startChat(host, "", { audience: "friends" }, 400);
    await startChat(host, "with poll", { audience: "friends" }, 201).then(async (post) => {
      await expect(`/api/voice-chats/${post.id}/end`, { user: host, method: "POST" }, 204);
    });
    await expect("/api/posts", {
      user: host, method: "POST",
      body: { content: "poll chat", voiceChat: { audience: "friends" }, poll: { title: "t", options: ["a", "b"], anonymous: false } },
    }, 400);
    await startChat(host, "nobody invited", { audience: "people", inviteeIds: [] }, 400);

    // --- friends-only chat ---------------------------------------------------
    const friendsChat = await startChat(host, "friends hangout", { audience: "friends" });
    assert.equal(friendsChat.voiceChat.audience, "friends");
    assert.equal(friendsChat.voiceChat.endedAt, null);
    await pool.query("UPDATE voice_chats SET participant_count = 1 WHERE post_id = $1", [friendsChat.id]);
    livekit.rooms.set(friendsChat.id, new Set([friend.id]));
    await startChat(host, "second", { audience: "public" }, 409);
    livekit.rooms.delete(friendsChat.id);
    await pool.query("UPDATE voice_chats SET participant_count = 0 WHERE post_id = $1", [friendsChat.id]);
    const emptyFirst = await startChat(friend, "empty first", { audience: "public" });
    const replacement = await startChat(friend, "replaces the empty one", { audience: "public" });
    const { rows: [replaced] } = await pool.query("SELECT ended_at FROM voice_chats WHERE post_id = $1", [emptyFirst.id]);
    assert.ok(replaced.ended_at);
    await expect(`/api/voice-chats/${replacement.id}/end`, { user: friend, method: "POST" }, 204);
    const ghost = await startChat(friend, "left behind", { audience: "public" });
    await pool.query("UPDATE voice_chats SET participant_count = 1 WHERE post_id = $1", [ghost.id]);
    livekit.rooms.set(ghost.id, new Set([friend.id]));
    const afterGhost = await startChat(friend, "after a stale connection", { audience: "public" });
    const { rows: [ghostRow] } = await pool.query("SELECT ended_at FROM voice_chats WHERE post_id = $1", [ghost.id]);
    assert.ok(ghostRow.ended_at);
    await expect(`/api/voice-chats/${afterGhost.id}/end`, { user: friend, method: "POST" }, 204);

    await expect(`/api/posts/${friendsChat.id}`, { user: friend });
    await expect(`/api/posts/${friendsChat.id}`, { user: stranger }, 404);
    await expect(`/api/posts/${friendsChat.id}`, {}, 404);
    assert.ok((await feedIds(friend)).includes(friendsChat.id));
    assert.ok(!(await feedIds(stranger)).includes(friendsChat.id));
    assert.ok(!(await feedIds(undefined)).includes(friendsChat.id));
    const states = await expect(`/api/posts/states?ids=${friendsChat.id}`, { user: stranger });
    assert.deepEqual(states.posts, []);
    const profile = await expect(`/api/profiles/${host.handle}`, { user: stranger });
    assert.ok(!JSON.stringify(profile).includes(friendsChat.id));

    // Restricted chats cannot be replied to, quoted or reposted, so they never surface elsewhere.
    await expect(`/api/posts/${friendsChat.id}/replies`, { user: friend, method: "POST", body: { content: "hi" } }, 404);
    await expect("/api/posts", { user: friend, method: "POST", body: { content: "q", quotedPostId: friendsChat.id } }, 404);
    await expect(`/api/posts/${friendsChat.id}/repost`, { user: friend, method: "PUT", body: {} }, 404);

    // Tokens follow the same audience.
    await expect(`/api/voice-chats/${friendsChat.id}/token`, { user: stranger, method: "POST" }, 404);
    const ticket = await expect(`/api/voice-chats/${friendsChat.id}/token`, { user: friend, method: "POST" });
    assert.equal(ticket.url, env.LIVEKIT_URL);
    const claims = JSON.parse(Buffer.from(ticket.token.split(".")[1], "base64url").toString());
    assert.equal(claims.sub, friend.id);
    assert.equal(claims.video.room, friendsChat.id);
    assert.equal(claims.video.canPublishData, false);
    assert.deepEqual(claims.video.canPublishSources, ["microphone", "screen_share", "screen_share_audio"]);
    const { rows: [joinMark] } = await pool.query("SELECT last_join_at FROM voice_chats WHERE post_id = $1", [friendsChat.id]);
    assert.ok(joinMark.last_join_at);

    // The room fills up at VOICE_CHAT_MAX_PARTICIPANTS; people already inside can rejoin.
    livekit.rooms.set(friendsChat.id, new Set([host.id, friend.id, randomUUID()]));
    await expect(`/api/voice-chats/${friendsChat.id}/token`, { user: friend, method: "POST" });
    await expect(`/api/voice-chats/${friendsChat.id}/token`, { user: host, method: "POST" });
    const state = await expect(`/api/voice-chats/${friendsChat.id}`, { user: friend });
    assert.deepEqual(state.participants.map((user) => user.id).sort(), [friend.id, host.id].sort());

    // Only the host ends it; then it is over for everyone.
    await expect(`/api/voice-chats/${friendsChat.id}/end`, { user: friend, method: "POST" }, 403);
    await expect(`/api/voice-chats/${friendsChat.id}/end`, { user: host, method: "POST" }, 204);
    assert.ok(livekit.calls.some((call) => call.method === "DeleteRoom" && call.input.room === friendsChat.id));
    await expect(`/api/voice-chats/${friendsChat.id}/token`, { user: friend, method: "POST" }, 410);
    const ended = await expect(`/api/posts/${friendsChat.id}`, { user: friend });
    assert.notEqual(ended.post.voiceChat.endedAt, null);

    // --- invite-only chat ----------------------------------------------------
    const peopleChat = await startChat(host, "invite only", { audience: "people", inviteeIds: [invitee.id] });
    await expect(`/api/posts/${peopleChat.id}`, { user: invitee });
    await expect(`/api/posts/${peopleChat.id}`, { user: friend }, 404);
    await expect(`/api/voice-chats/${peopleChat.id}/token`, { user: friend, method: "POST" }, 404);
    await expect(`/api/voice-chats/${peopleChat.id}/token`, { user: invitee, method: "POST" });
    const inbox = await expect("/api/notifications?extendedKinds=true&voiceChats=true", { user: invitee });
    assert.deepEqual(inbox.notifications.map((item) => [item.kind, item.postId]), [["voice_chat_invite", peopleChat.id]]);
    // Older clients only know a closed set of kinds.
    const legacy = await expect("/api/notifications?extendedKinds=true", { user: invitee });
    assert.equal(legacy.notifications[0].kind, "mention");

    // A removed person cannot come back.
    await expect(`/api/voice-chats/${peopleChat.id}/remove/${invitee.id}`, { user: invitee, method: "POST" }, 403);
    await expect(`/api/voice-chats/${peopleChat.id}/remove/${invitee.id}`, { user: host, method: "POST" }, 204);
    await expect(`/api/voice-chats/${peopleChat.id}/token`, { user: invitee, method: "POST" }, 403);
    await expect(`/api/voice-chats/${peopleChat.id}/end`, { user: host, method: "POST" }, 204);

    // --- public chat ---------------------------------------------------------
    const publicChat = await startChat(host, "open mic", { audience: "public" });
    await expect(`/api/posts/${publicChat.id}`, {});
    assert.ok((await feedIds(stranger)).includes(publicChat.id));
    await expect(`/api/voice-chats/${publicChat.id}/token`, { user: stranger, method: "POST" });
    // Signed-out visitors may look but not join.
    await expect(`/api/voice-chats/${publicChat.id}/token`, { method: "POST" }, 401);

    // --- deafen, host mute and vote kick --------------------------------------
    const updates = () => livekit.calls.filter((call) => call.method === "UpdateParticipant");
    await expect(`/api/voice-chats/${publicChat.id}/deafen`, { user: friend, method: "POST", body: { deafened: true } }, 409);
    await expect(`/api/voice-chats/${publicChat.id}/watching`, { user: friend, method: "POST", body: { watching: [host.id] } }, 409);
    livekit.rooms.set(publicChat.id, new Set([host.id, friend.id, stranger.id, invitee.id]));
    await expect(`/api/voice-chats/${publicChat.id}/deafen`, { user: friend, method: "POST", body: { deafened: true } }, 204);
    assert.deepEqual(updates().at(-1).input.attributes, { deafened: "1" });

    const watch = (user, watching, status = 204) =>
      expect(`/api/voice-chats/${publicChat.id}/watching`, { user, method: "POST", body: { watching } }, status);
    await watch(friend, "everyone", 400);
    await watch(friend, ["not-a-uuid"], 400);
    await watch(friend, Array.from({ length: 26 }, () => randomUUID()), 400);
    await expect(`/api/voice-chats/${publicChat.id}/watching`, { user: friend, method: "POST", body: { watching: [], extra: 1 } }, 400);
    await watch(friend, [host.id, host.id, friend.id, randomUUID(), stranger.id]);
    assert.equal(updates().at(-1).input.identity, friend.id);
    assert.deepEqual(updates().at(-1).input.attributes, { watching: `${host.id},${stranger.id}` });
    await watch(friend, []);
    assert.deepEqual(updates().at(-1).input.attributes, { watching: "" });
    await expect(`/api/voice-chats/${publicChat.id}/watching`, { method: "POST", body: { watching: [] } }, 401);

    await expect(`/api/voice-chats/${publicChat.id}/mute/${stranger.id}`, { user: friend, method: "POST", body: { muted: true } }, 403);
    await expect(`/api/voice-chats/${publicChat.id}/mute/${stranger.id}`, { user: host, method: "POST", body: { muted: true } }, 204);
    // Protobuf JSON leaves false fields out.
    assert.notEqual(updates().at(-1).input.permission.canPublish, true);
    assert.deepEqual(updates().at(-1).input.attributes, { hostMuted: "1" });
    let muted = await expect(`/api/voice-chats/${publicChat.id}/token`, { user: stranger, method: "POST" });
    let mutedClaims = JSON.parse(Buffer.from(muted.token.split(".")[1], "base64url").toString());
    assert.equal(mutedClaims.video.canPublish, false);
    assert.deepEqual(mutedClaims.video.canPublishSources ?? [], []);
    assert.equal(mutedClaims.attributes.hostMuted, "1");
    await expect(`/api/voice-chats/${publicChat.id}/mute/${stranger.id}`, { user: host, method: "POST", body: { muted: false } }, 204);
    muted = await expect(`/api/voice-chats/${publicChat.id}/token`, { user: stranger, method: "POST" });
    mutedClaims = JSON.parse(Buffer.from(muted.token.split(".")[1], "base64url").toString());
    assert.equal(mutedClaims.video.canPublish, true);

    // Nobody can vote out the host or themselves.
    await expect(`/api/voice-chats/${publicChat.id}/kick-vote/${host.id}`, { user: friend, method: "POST", body: { vote: true } }, 400);
    await expect(`/api/voice-chats/${publicChat.id}/kick-vote/${friend.id}`, { user: friend, method: "POST", body: { vote: true } }, 400);
    // Three others in the room: three quarters of them, so all three votes remove the stranger. A vote can be taken back.
    let tally = await expect(`/api/voice-chats/${publicChat.id}/kick-vote/${stranger.id}`, { user: friend, method: "POST", body: { vote: true } });
    assert.deepEqual(tally, { votes: 1, needed: 3, kicked: false });
    assert.deepEqual(JSON.parse(updates().at(-1).input.attributes.kickVotes), [friend.id]);
    tally = await expect(`/api/voice-chats/${publicChat.id}/kick-vote/${stranger.id}`, { user: friend, method: "POST", body: { vote: false } });
    assert.equal(tally.votes, 0);
    await expect(`/api/voice-chats/${publicChat.id}/kick-vote/${stranger.id}`, { user: friend, method: "POST", body: { vote: true } });
    tally = await expect(`/api/voice-chats/${publicChat.id}/kick-vote/${stranger.id}`, { user: invitee, method: "POST", body: { vote: true } });
    assert.deepEqual(tally, { votes: 2, needed: 3, kicked: false });
    tally = await expect(`/api/voice-chats/${publicChat.id}/kick-vote/${stranger.id}`, { user: host, method: "POST", body: { vote: true } });
    assert.deepEqual(tally, { votes: 3, needed: 3, kicked: true });
    assert.equal(livekit.rooms.get(publicChat.id).has(stranger.id), false);
    await expect(`/api/voice-chats/${publicChat.id}/token`, { user: stranger, method: "POST" }, 403);
    // With only one other person left, a vote kick is not possible.
    livekit.rooms.set(publicChat.id, new Set([friend.id, invitee.id]));
    await expect(`/api/voice-chats/${publicChat.id}/kick-vote/${invitee.id}`, { user: friend, method: "POST", body: { vote: true } }, 409);

    const target = await account("vc_target");
    livekit.rooms.set(publicChat.id, new Set([host.id, friend.id, invitee.id, target.id, randomUUID()]));
    const tallies = await Promise.all([host, friend, invitee].map((user) =>
      expect(`/api/voice-chats/${publicChat.id}/kick-vote/${target.id}`, { user, method: "POST", body: { vote: true } })));
    assert.deepEqual(tallies.map((entry) => entry.votes).sort(), [1, 2, 3]);
    assert.equal(tallies.filter((entry) => entry.kicked).length, 1);
    assert.equal(livekit.rooms.get(publicChat.id).has(target.id), false);

    const { endChat, JOIN_GRACE_MS } = await import("../src/voice-chats.ts");
    const idleChat = await startChat(invitee, "idle", { audience: "public" });
    await pool.query("UPDATE voice_chats SET participant_count = 0, empty_since = now() - interval '1 minute' WHERE post_id = $1", [idleChat.id]);
    await expect(`/api/voice-chats/${idleChat.id}/token`, { user: friend, method: "POST" });
    assert.equal(await endChat(idleChat.id, { idleFor: 30_000 }), false);
    await pool.query("UPDATE voice_chats SET last_join_at = now() - $2 * interval '1 millisecond' WHERE post_id = $1", [idleChat.id, JOIN_GRACE_MS + 1000]);
    await pool.query("UPDATE voice_chats SET participant_count = 1 WHERE post_id = $1", [idleChat.id]);
    assert.equal(await endChat(idleChat.id, { idleFor: 30_000 }), false);
    await pool.query("UPDATE voice_chats SET participant_count = 0 WHERE post_id = $1", [idleChat.id]);
    assert.equal(await endChat(idleChat.id, { idleFor: 30_000 }), true);
    await expect(`/api/voice-chats/${idleChat.id}/token`, { user: friend, method: "POST" }, 410);
    livekit.rooms.set(publicChat.id, new Set([friend.id, invitee.id]));

    const { AccessToken } = await import("livekit-server-sdk");
    async function webhook(event) {
      const body = JSON.stringify(event);
      const token = new AccessToken(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);
      token.sha256 = createHash("sha256").update(body).digest("base64");
      const response = await request("/webhooks/livekit", {
        method: "POST",
        body,
        headers: { Authorization: await token.toJwt(), "Content-Type": "application/webhook+json" },
      });
      assert.equal(response.status, 200);
    }
    const settled = () => new Promise((resolve) => setTimeout(resolve, 800));
    const countOf = async (postId) =>
      (await pool.query("SELECT participant_count, empty_since FROM voice_chats WHERE post_id = $1", [postId])).rows[0];
    const syncs = () => livekit.calls.filter((call) => call.method === "ListParticipants" && call.input.room === publicChat.id).length;
    const before = syncs();
    await webhook({ event: "participant_joined", room: { name: publicChat.id }, participant: { sid: "PA_a" } });
    await webhook({ event: "participant_joined", room: { name: publicChat.id }, participant: { sid: "PA_b" } });
    await webhook({ event: "participant_left", room: { name: publicChat.id }, participant: { sid: "PA_c" } });
    await settled();
    assert.equal(syncs() - before, 1);
    let counted = await countOf(publicChat.id);
    assert.equal(counted.participant_count, 2);
    assert.equal(counted.empty_since, null);
    livekit.rooms.set(publicChat.id, new Set());
    await webhook({ event: "participant_left", room: { name: publicChat.id }, participant: { sid: "PA_a" } });
    await settled();
    counted = await countOf(publicChat.id);
    assert.equal(counted.participant_count, 0);
    assert.notEqual(counted.empty_since, null);

    // Webhooks must be signed by our LiveKit key.
    await expect("/webhooks/livekit", {
      method: "POST",
      body: JSON.stringify({ event: "room_finished", room: { name: publicChat.id } }),
      headers: { Authorization: "nope", "Content-Type": "application/webhook+json" },
    }, 401);

    assert.deepEqual(await expect("/api/voice-chats"), { available: true });

    const moderator = await account("vc_moderator");
    await pool.query("UPDATE users SET role = 'moderator' WHERE id = $1", [moderator.id]);
    const staff = { headers: { Origin: env.ADMIN_ORIGIN } };
    await expect("/api/admin/voice-chats", { user: host, ...staff }, 403);
    const overview = await expect("/api/admin/voice-chats", { user: moderator, ...staff });
    assert.equal(overview.available, true);
    assert.equal(overview.server.status, "ok");
    assert.deepEqual(overview.live.map((chat) => chat.postId), [publicChat.id]);
    assert.equal(overview.live[0].host.handle, host.handle);
    assert.ok(overview.recent.some((chat) => chat.postId === friendsChat.id));

    const staffChat = await startChat(friend, "staff ends this", { audience: "public" });
    await expect(`/api/admin/voice-chats/${staffChat.id}/end`, { user: friend, method: "POST", ...staff }, 403);
    await expect(`/api/admin/voice-chats/${staffChat.id}/end`, { user: moderator, method: "POST" }, 403);
    await expect(`/api/admin/voice-chats/${staffChat.id}/end`, { user: moderator, method: "POST", ...staff }, 204);
    await expect(`/api/admin/voice-chats/${staffChat.id}/end`, { user: moderator, method: "POST", ...staff }, 410);
    await expect(`/api/voice-chats/${staffChat.id}/token`, { user: stranger, method: "POST" }, 410);
    assert.ok(livekit.calls.some((call) => call.method === "DeleteRoom" && call.input.room === staffChat.id));
    const { rows: logged } = await pool.query(
      "SELECT actor_handle, target_handle FROM moderation_activity WHERE action = 'endVoiceChat' AND target_id = $1",
      [staffChat.id],
    );
    assert.deepEqual(logged, [{ actor_handle: moderator.handle, target_handle: friend.handle }]);

    // Deleting the post closes its room.
    await expect(`/api/posts/${publicChat.id}`, { user: host, method: "DELETE" }, 204);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(livekit.calls.some((call) => call.method === "DeleteRoom" && call.input.room === publicChat.id));
  } finally {
    await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
    await new Promise((resolve) => livekit.server.close(resolve));
    await pool?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
  }
});
