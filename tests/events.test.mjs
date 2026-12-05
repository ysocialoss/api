import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { config } from "dotenv";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import sharp from "sharp";
import { fakeR2 } from "./helpers/fake-r2.mjs";
import { resolveBadge } from "../src/profile-badges.ts";

config({ path: new URL("../.env", import.meta.url), quiet: true });

test("events run through their stages with private submissions, review, voting and results", async (t) => {
  const connection = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const name = `ysocial_events_test_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  const appOrigin = "http://localhost:3000";
  const adminOrigin = "http://localhost:3200";
  const scanner = createServer((req, res) => {
    req.resume();
    req.on("end", () => res.writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ is_nsfw: false, confidence_percentage: 1 })));
  }).listen(0, "127.0.0.1");
  await once(scanner, "listening");
  t.after(() => new Promise((resolve) => scanner.close(resolve)));
  t.after(() => connection.end());
  await connection.query(`CREATE DATABASE ${name}`);
  Object.assign(process.env, {
    DATABASE_URL: url.href,
    NODE_ENV: "test",
    NSFW_CHECK_URL: `http://127.0.0.1:${scanner.address().port}`,
    APP_ORIGIN: appOrigin,
    ADMIN_ORIGIN: adminOrigin,
    R2_ACCOUNT_ID: "a".repeat(32),
    R2_BUCKET: "event-tests",
    R2_ACCESS_KEY_ID: "test-access-key",
    R2_SECRET_ACCESS_KEY: "test-secret-key",
  });
  const { db, pool } = await import("../src/db/index.ts");
  let server;
  try {
    const { app } = await import("../src/app.ts");
    const { hash } = await import("../src/auth/secrets.ts");
    const { avatarStorage } = await import("../src/storage/r2.ts");
    const { flushMediaDeletions } = await import("../src/storage/media-lifecycle.ts");
    const objects = fakeR2(t, avatarStorage, { keys: /^(event-assets|event-images|flagged-images)\/[0-9a-f-]{36}\.avif$/ });
    await migrate(db, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });

    async function createUser(handle, role = "user", age = "30 days") {
      const token = randomUUID();
      const { rows: [user] } = await pool.query(
        "INSERT INTO users (handle, role, approved_at, created_at) VALUES ($1, $2, now(), now() - $3::interval) RETURNING id",
        [handle, role, age],
      );
      const { rows: [identity] } = await pool.query(
        "INSERT INTO auth_identities (issuer, subject, user_id) VALUES ('https://test.invalid', $1, $2) RETURNING id",
        [handle, user.id],
      );
      await pool.query(
        "INSERT INTO auth_sessions (token_hash, identity_id, encrypted_tokens, refresh_after, expires_at) VALUES ($1, $2, 'unused', now() + interval '1 day', now() + interval '2 days')",
        [hash(token), identity.id],
      );
      return { cookie: `session=${token}`, id: user.id };
    }
    const admin = await createUser("ev_admin", "admin");
    const moderator = await createUser("ev_moderator", "moderator");
    const alice = await createUser("ev_alice");
    const bob = await createUser("ev_bob");
    const carol = await createUser("ev_carol");
    const newbie = await createUser("ev_newbie", "user", "1 hour");

    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    async function call(path, { user, method = "GET", body, raw } = {}) {
      const headers = { Origin: path.startsWith("/api/admin/") ? adminOrigin : appOrigin };
      if (user) headers.Cookie = user.cookie;
      if (raw) headers["Content-Type"] = "application/octet-stream";
      else if (body !== undefined) headers["Content-Type"] = "application/json";
      const response = await fetch(base + path, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
      const text = await response.text();
      return { status: response.status, body: text && response.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text };
    }
    const png = await sharp({ create: { width: 128, height: 96, channels: 3, background: "#347768" } }).png().toBuffer();
    const adminBase = "/api/admin/features/events";
    const hours = (n) => new Date(Date.now() + n * 3600_000).toISOString();

    assert.equal((await call(adminBase)).status, 401);
    assert.equal((await call(adminBase, { user: alice })).status, 403);
    assert.equal((await call(adminBase, { user: moderator })).status, 200);
    assert.deepEqual((await call("/api/admin/features", { user: moderator })).body.features.map((f) => f.id), ["invites", "events"]);

    assert.equal((await call(adminBase, { user: moderator, method: "POST", body: { slug: "logo-contest", title: "Logo contest" } })).status, 403);
    assert.equal((await call(adminBase, { user: admin, method: "POST", body: { slug: "new", title: "x" } })).status, 400);
    const created = await call(adminBase, { user: admin, method: "POST", body: { slug: "logo-contest", title: "Logo contest" } });
    assert.equal(created.status, 201);
    const id = created.body.event.id;
    assert.equal((await call(adminBase, { user: admin, method: "POST", body: { slug: "logo-contest", title: "Again" } })).status, 409);
    const draft = await call(adminBase, { user: admin, method: "POST", body: { slug: "secret-draft", title: "Secret" } });

    const fields = [
      { key: "name", label: "Name", type: "text", required: true, maxLength: 40 },
      { key: "pitch", label: "Pitch", type: "longtext", required: false },
      { key: "logo", label: "Logo", type: "image", required: true },
      { key: "rules", label: "I accept the rules", type: "checkbox", required: true },
    ];
    const settings = { maxSubmissionsPerUser: 1, votesPerUser: 1, showLiveCounts: false, anonymize: false, requireReview: true, minAccountAgeDays: 7 };
    const patch = (body, user = admin, eventId = id) => call(`${adminBase}/${eventId}`, { user, method: "PATCH", body });
    assert.equal((await patch({ fields, settings }, moderator)).status, 403);
    assert.equal((await patch({ fields, settings: { ...settings, votesPerUser: 0 } })).status, 400);
    assert.equal((await patch({ title: "Logo contest", description: "Make **logos**.", rules: "Be nice.", reward: "A badge", fields, settings })).status, 200);
    assert.equal((await patch({ visibility: "published" })).status, 409);

    const stagesBody = (list) => ({ stages: list });
    const stage = (kind, title, from, to) => ({ kind, title, blurb: "", startsAt: hours(from), endsAt: hours(to) });
    assert.equal((await call(`${adminBase}/${id}/stages`, { user: admin, method: "PUT", body: stagesBody([stage("submission", "Send", -1, 2), stage("voting", "Vote", 1, 3)]) })).status, 400);
    const staged = await call(`${adminBase}/${id}/stages`, {
      user: admin, method: "PUT",
      body: stagesBody([stage("submission", "Gathering", -1, 1), stage("review", "Judging", 1, 2), stage("voting", "Voting", 2, 3), stage("results", "Winners", 3, 4)]),
    });
    assert.equal(staged.status, 200);
    const [sSubmit, sReview, sVote] = staged.body.stages;
    assert.equal(staged.body.currentStageId, sSubmit.id);
    assert.equal((await patch({ visibility: "published" })).status, 200);

    const list = await call("/api/events");
    assert.deepEqual(list.body.events.map((e) => [e.slug, e.phase, e.stage.kind]), [["logo-contest", "live", "submission"]]);
    assert.equal((await call("/api/events/secret-draft")).status, 404);
    assert.equal((await call("/api/events/Bad_Slug")).status, 404);

    const open = await call("/api/events/logo-contest");
    assert.equal(open.status, 200);
    assert.equal(open.body.currentStageId, sSubmit.id);
    assert.equal(open.body.galleryOpen, false);
    assert.equal(open.body.viewer.signedIn, false);
    assert.equal(open.body.event.settings.votesPerUser, 1);

    const upload = (user) => call("/api/events/logo-contest/submission-images", { user, method: "POST", raw: png });
    assert.equal((await upload(undefined)).status, 401);
    assert.equal((await upload(newbie)).status, 403);
    const aliceImage = await upload(alice);
    assert.equal(aliceImage.status, 201, JSON.stringify(aliceImage.body));
    assert.equal([...objects.keys()].filter((key) => key.startsWith("event-images/")).length, 1);
    const bobImage = await upload(bob);
    const carolImage = await upload(carol);

    const entry = (image, extra = {}) => ({ data: { name: "Sun", pitch: "Warm", logo: image, rules: true, ...extra } });
    const submit = (body, user = alice) => call("/api/events/logo-contest/my-submissions", { user, method: "POST", body });
    assert.equal((await submit(entry(aliceImage.body.id), null)).status, 401);
    assert.equal((await submit(entry(aliceImage.body.id))).status, 201);
    const mine = (await call("/api/events/logo-contest", { user: alice })).body.viewer.submissions;
    assert.equal(mine.length, 1);
    assert.equal(mine[0].status, "pending");
    assert.deepEqual(mine[0].images.map((image) => image.id), [aliceImage.body.id]);
    const aliceEntry = mine[0].id;

    assert.equal((await submit(entry(aliceImage.body.id))).status, 409);
    assert.equal((await submit({ data: { name: "", logo: bobImage.body.id, rules: true } }, bob)).status, 400);
    assert.equal((await submit({ data: { name: "Moon", logo: bobImage.body.id, rules: false } }, bob)).status, 400);
    assert.equal((await submit({ data: { ...entry(bobImage.body.id).data, other: 1 } }, bob)).status, 400);
    assert.equal((await submit(entry(aliceImage.body.id), bob)).status, 400);
    assert.equal((await submit(entry(carolImage.body.id), newbie)).status, 403);
    assert.equal((await submit(entry(bobImage.body.id, { name: "Moon" }), bob)).status, 201);
    const bobEntry = (await call("/api/events/logo-contest", { user: bob })).body.viewer.submissions[0].id;

    const imageUrl = (image) => `/api/events/logo-contest/images/${image}`;
    assert.equal((await call(imageUrl(aliceImage.body.id), { user: alice })).status, 200);
    assert.equal((await call(imageUrl(aliceImage.body.id))).status, 404);
    assert.equal((await call(imageUrl(aliceImage.body.id), { user: bob })).status, 404);
    assert.equal((await call("/api/events/logo-contest/submissions", { user: carol })).status, 403);
    assert.equal((await call(`/api/events/logo-contest/votes/${aliceEntry}`, { user: carol, method: "PUT" })).status, 409);

    const edited = await call(`/api/events/logo-contest/my-submissions/${aliceEntry}`, { user: alice, method: "PUT", body: entry(aliceImage.body.id, { name: "Sunrise" }) });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.data.name, "Sunrise");
    assert.equal((await call(`/api/events/logo-contest/my-submissions/${aliceEntry}`, { user: bob, method: "PUT", body: entry(bobImage.body.id) })).status, 404);

    const unused = await upload(carol);
    const unusedKey = (await pool.query("SELECT object_key FROM event_submission_images WHERE id = $1", [unused.body.id])).rows[0].object_key;
    assert.equal((await call(`/api/events/logo-contest/submission-images/${unused.body.id}`, { user: carol, method: "DELETE" })).status, 204);
    await flushMediaDeletions();
    assert.equal(objects.has(unusedKey), false);

    const queue = await call(`${adminBase}/${id}/submissions?status=pending`, { user: moderator });
    assert.equal(queue.status, 200);
    assert.equal(queue.body.total, 2);
    assert.equal((await call(`${adminBase}/${id}/submissions/${aliceEntry}/images/${aliceImage.body.id}`, { user: moderator })).status, 200);
    const review = (entryId, body, user = moderator) => call(`${adminBase}/${id}/submissions/${entryId}`, { user, method: "PATCH", body });
    assert.equal((await review(aliceEntry, { status: "approved" }, alice)).status, 403);
    assert.equal((await review(bobEntry, { status: "rejected", reviewNote: "private" })).status, 400);
    assert.equal((await review(bobEntry, { status: "rejected", reviewNote: "looks copied", feedback: "Please send original work." })).status, 204);
    const rejected = (await call("/api/events/logo-contest", { user: bob })).body.viewer.submissions[0];
    assert.equal(rejected.status, "rejected");
    assert.equal(rejected.feedback, "Please send original work.");
    assert.equal("reviewNote" in rejected, false);
    assert.equal((await review(aliceEntry, { status: "approved" })).status, 204);

    const resubmitted = await call(`/api/events/logo-contest/my-submissions/${bobEntry}`, { user: bob, method: "PUT", body: entry(bobImage.body.id, { name: "Moon, redrawn" }) });
    assert.equal(resubmitted.status, 200);
    assert.equal(resubmitted.body.status, "pending");
    assert.equal(resubmitted.body.feedback, null);
    assert.equal((await review(bobEntry, { status: "approved" })).status, 204);

    const override = (stageId, user = admin) => call(`${adminBase}/${id}/override`, { user, method: "PUT", body: { stageId } });
    assert.equal((await override(sVote.id, moderator)).status, 403);
    assert.equal((await override(randomUUID())).status, 400);
    const voting = await override(sVote.id);
    assert.equal(voting.status, 200);
    assert.equal(voting.body.currentStageId, sVote.id);
    assert.equal(voting.body.overridden, true);

    assert.equal((await call(`/api/events/logo-contest/my-submissions/${aliceEntry}`, { user: alice, method: "PUT", body: entry(aliceImage.body.id) })).status, 409);
    assert.equal((await call(`/api/events/logo-contest/my-submissions/${aliceEntry}`, { user: alice, method: "DELETE" })).status, 409);
    assert.equal((await upload(alice)).status, 409);

    const gallery = await call("/api/events/logo-contest/submissions", { user: carol });
    assert.equal(gallery.status, 200);
    assert.equal(gallery.body.total, 2);
    assert.deepEqual(gallery.body.submissions.map((s) => s.data.name), ["Sunrise", "Moon, redrawn"]);
    assert.ok(gallery.body.submissions.every((s) => s.votes === null && s.author.handle.startsWith("ev_")));
    assert.equal((await call(imageUrl(aliceImage.body.id), { user: carol })).status, 200);
    assert.equal((await call(imageUrl(aliceImage.body.id))).status, 200);

    const vote = (entryId, user = carol, method = "PUT") => call(`/api/events/logo-contest/votes/${entryId}`, { user, method });
    assert.equal((await vote(aliceEntry, null)).status, 401);
    assert.equal((await vote(aliceEntry, newbie)).status, 403);
    assert.equal((await vote(aliceEntry, alice)).status, 403);
    assert.equal((await vote(randomUUID())).status, 404);
    assert.deepEqual((await vote(aliceEntry)).body, { votesUsed: 1, votesRemaining: 0 });
    assert.deepEqual((await vote(aliceEntry)).body, { votesUsed: 1, votesRemaining: 0 });
    assert.equal((await vote(bobEntry)).status, 409);
    assert.deepEqual((await vote(aliceEntry, carol, "DELETE")).body, { votesUsed: 0, votesRemaining: 1 });
    assert.deepEqual((await vote(bobEntry)).body, { votesUsed: 1, votesRemaining: 0 });
    assert.equal((await vote(bobEntry, alice)).status, 200);

    const viewed = await call("/api/events/logo-contest", { user: carol });
    assert.deepEqual([viewed.body.viewer.votesUsed, viewed.body.viewer.votesRemaining, viewed.body.galleryOpen], [1, 0, true]);
    const hidden = await call("/api/events/logo-contest/submissions", { user: carol });
    assert.deepEqual(hidden.body.submissions.map((s) => [s.votes, s.voted]), [[null, false], [null, true]]);

    const ranking = await call(`${adminBase}/${id}/winners`, { user: moderator });
    assert.deepEqual(ranking.body.submissions.map((s) => [s.data.name, s.votes]), [["Moon, redrawn", 2], ["Sunrise", 0]]);
    assert.equal((await patch({ settings: { ...settings, showLiveCounts: true } })).status, 200);
    const shown = await call("/api/events/logo-contest/submissions", { user: carol });
    assert.deepEqual(shown.body.submissions.map((s) => s.votes), [0, 2]);
    assert.equal((await patch({ settings: { ...settings, showLiveCounts: false, anonymize: true } })).status, 200);
    const anonymous = await call("/api/events/logo-contest/submissions", { user: carol });
    assert.ok(anonymous.body.submissions.every((s) => s.author === null));

    assert.equal((await patch({ fields: [] })).status, 409);
    assert.equal((await patch({ fields: [...fields, { key: "site", label: "Site", type: "url", required: false }] })).status, 200);
    assert.equal((await call(`${adminBase}/${id}`, { user: admin, method: "DELETE" })).status, 409);

    assert.equal((await call("/api/events/logo-contest/results")).status, 404);
    const winners = (user, body) => call(`${adminBase}/${id}/winners`, { user, method: "POST", body });
    const placed = { results: [{ submissionId: bobEntry, place: 1, note: "Clean and bold" }, { submissionId: aliceEntry, place: 2 }], badgeMaxPlace: 1, badgeReason: "Won the logo contest" };
    assert.equal((await winners(moderator, placed)).status, 403);
    assert.equal((await winners(admin, { results: [{ submissionId: randomUUID(), place: 1 }] })).status, 400);
    assert.equal((await winners(admin, { results: [{ submissionId: bobEntry, place: 1 }, { submissionId: bobEntry, place: 2 }] })).status, 400);
    const published = await winners(admin, placed);
    assert.equal(published.status, 200, JSON.stringify(published.body));
    assert.equal(published.body.skippedBadges, 0);
    const badges = async (user) => (await pool.query("SELECT badges FROM users WHERE id = $1", [user.id])).rows[0].badges.map((b) => b.key);
    assert.deepEqual(await badges(bob), ["event-winner"]);
    assert.deepEqual(await badges(alice), []);
    const stored = (await pool.query("SELECT badges FROM users WHERE id = $1", [bob.id])).rows[0].badges;
    assert.equal(resolveBadge(stored[0]).tooltip, "Won the logo contest");
    assert.equal(resolveBadge({ id: "x", key: "event-winner" }).tooltip, "Won a community event");
    assert.equal((await winners(admin, placed)).status, 200);
    assert.deepEqual(await badges(bob), ["event-winner"]);

    const results = await call("/api/events/logo-contest/results");
    assert.equal(results.status, 200);
    assert.deepEqual(results.body.results.map((r) => [r.place, r.data.name, r.votes, r.note]), [[1, "Moon, redrawn", 2, "Clean and bold"], [2, "Sunrise", 0, null]]);
    assert.ok(results.body.results.every((r) => r.author.handle.startsWith("ev_")));
    const ended = await call("/api/events/logo-contest");
    assert.deepEqual([ended.body.event.resultsPublished, ended.body.phase], [true, "ended"]);

    assert.equal((await call(`${adminBase}/${id}/winners`, { user: admin, method: "DELETE" })).status, 204);
    assert.equal((await call("/api/events/logo-contest/results")).status, 404);

    assert.equal((await override(null)).body.overridden, false);
    const activity = await pool.query("SELECT action FROM moderation_activity WHERE action LIKE '%Event%' ORDER BY created_at");
    for (const action of ["createEvent", "updateEvent", "setEventStages", "setEventStageOverride", "reviewEventSubmission", "publishEventResults", "unpublishEventResults"])
      assert.ok(activity.rows.some((row) => row.action === action), action);

    assert.equal((await call(`${adminBase}/${draft.body.event.id}`, { user: admin, method: "DELETE" })).status, 204);
    assert.equal((await call(`${adminBase}/${draft.body.event.id}`, { user: admin })).status, 404);

    const asset = await call(`${adminBase}/${id}/assets`, { user: admin, method: "POST", raw: png });
    assert.equal(asset.status, 201, JSON.stringify(asset.body));
    assert.equal((await call(`${adminBase}/${id}/assets`, { user: moderator, method: "POST", raw: png })).status, 403);
    assert.equal((await patch({ coverAssetId: randomUUID() })).status, 400);
    assert.equal((await patch({ coverAssetId: asset.body.id })).status, 200);
    assert.equal((await call("/api/events/logo-contest")).body.event.cover.id, asset.body.id);
    assert.equal((await call(`/api/events/logo-contest/assets/${asset.body.id}`)).status, 200);
    assert.equal((await call(`/api/events/logo-contest/assets/${randomUUID()}`)).status, 404);
    assert.equal((await call(`${adminBase}/${id}/assets/${asset.body.id}`, { user: moderator })).status, 200);

    const og = await call("/api/og/events/logo-contest");
    assert.equal(og.status, 200);
    assert.match(og.body, /Logo contest on ysocial/);
    assert.match(og.body, /http:\/\/localhost:3000\/events\/logo-contest/);
    assert.match(og.body, /og:image" content="http:\/\/localhost:3000\/api\/og\/events\/logo-contest\.png"/);
    assert.equal((await call("/api/og/events/secret-draft")).status, 404);
    const card = await fetch(`${base}/api/og/events/logo-contest.png`);
    assert.equal(card.status, 200);
    assert.equal(card.headers.get("content-type"), "image/png");
    const cardInfo = await sharp(Buffer.from(await card.arrayBuffer())).metadata();
    assert.deepEqual([cardInfo.width, cardInfo.height], [1200, 630]);
    assert.equal((await fetch(`${base}/api/og/events/secret-draft.png`)).status, 404);

    const { sweepUnusedMedia } = await import("../src/storage/media-sweep.ts");
    assert.equal(await sweepUnusedMedia(false), 0);
    const { collectExport } = await import("../src/data-export.ts");
    const exported = await collectExport(alice.id);
    assert.deepEqual(exported.files["events.json"].submissions.map((row) => [row.event, row.status]), [["logo-contest", "approved"]]);
    assert.deepEqual(exported.files["events.json"].votes.map((row) => [row.event, row.submission_id]), [["logo-contest", bobEntry]]);
    assert.ok(Object.keys(exported.media).some((key) => key.startsWith("media/event-images/")));

    const keys = (await pool.query("SELECT object_key FROM event_submission_images")).rows.map((row) => row.object_key);
    assert.equal(keys.length, 3);
    await pool.query("DELETE FROM auth_identities WHERE user_id = $1", [alice.id]);
    await pool.query("DELETE FROM users WHERE id = $1", [alice.id]);
    await flushMediaDeletions();
    assert.equal((await pool.query("SELECT 1 FROM event_submissions WHERE id = $1", [aliceEntry])).rowCount, 0);
    assert.equal((await pool.query("SELECT 1 FROM event_votes WHERE submission_id = $1", [aliceEntry])).rowCount, 0);
    assert.equal(keys.filter((key) => objects.has(key)).length, 2);
  } finally {
    server?.close();
    await pool.end();
    await connection.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  }
});
