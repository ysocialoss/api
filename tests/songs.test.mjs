import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

config({ path: new URL("../.env", import.meta.url), quiet: true });

const md5 = (digit) => digit.repeat(32);
const track = (id, overrides = {}) => ({
  id,
  readable: true,
  title: `Song ${id}`,
  title_short: `Song ${id}`,
  isrc: `ISRC${id}`,
  link: `https://www.deezer.com/track/${id}`,
  duration: 200,
  explicit_lyrics: false,
  release_date: "2001-03-12",
  preview: `https://cdnt-preview.dzcdn.net/api/1/1/a/b/${id}.mp3?hdnea=exp=${Math.floor(Date.now() / 1000) + 900}~acl=/x*~hmac=abc`,
  md5_image: md5("9"),
  artist: { id: 7, name: `Artist ${id}` },
  album: { id: 11, title: "The Album", md5_image: md5("a") },
  type: "track",
  ...overrides,
});

test("songs are searched, cached on selection, attached to posts and drafts, and played through the proxy", async (t) => {
  const connection = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const name = `ysocial_songs_test_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  const realFetch = globalThis.fetch;
  const calls = [];
  let deezerQuota = false;
  let songlink = () => new Response("{}", { status: 500 });
  let database;
  let server;
  try {
    await connection.query(`CREATE DATABASE ${name}`);
    Object.assign(process.env, {
      DATABASE_URL: url.href,
      NODE_ENV: "development",
      APP_ORIGIN: "http://localhost:3000",
      ADMIN_ORIGIN: "http://localhost:3200",
      SESSION_ENCRYPTION_KEY: "a".repeat(64),
      DEEZER_REQUESTS_PER_WINDOW: "1000",
    });
    delete process.env.SONGLINK_API_KEY;
    globalThis.fetch = async (input, init) => {
      const target = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
      const json = (body) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
      if (target.hostname === "api.deezer.com") {
        calls.push(`${target.pathname}${target.search}`);
        if (deezerQuota) return json({ error: { type: "Exception", message: "Quota limit exceeded", code: 4 } });
        const single = /^\/track\/(\d+)$/.exec(target.pathname);
        if (single) {
          const id = Number(single[1]);
          if (id === 404404) return json({ error: { type: "DataException", message: "no data", code: 800 } });
          return json(id === 6 ? track(6, { preview: "" }) : track(id));
        }
        const index = Number(target.searchParams.get("index") ?? 0);
        if (target.pathname === "/search/track" && target.searchParams.get("q") === "nothing") return json({ data: [], total: 0 });
        if (target.pathname === "/search/track" || target.pathname === "/chart/0/tracks") {
          const data = [1, 2].map((offset) => track(index * 10 + offset, target.pathname === "/chart/0/tracks" ? { title: "Chart hit" } : {}));
          return json({ data: [...data, { id: "broken" }], total: 4, next: index + 2 < 4 ? "https://api.deezer.com/next" : undefined });
        }
      }
      if (target.hostname === "cdnt-preview.dzcdn.net") {
        calls.push(`preview ${target.pathname} range=${new Headers(init?.headers).get("range") ?? "-"}`);
        const range = new Headers(init?.headers).get("range");
        const bytes = Buffer.from("0123456789");
        return range
          ? new Response(bytes.subarray(2, 6), { status: 206, headers: { "content-type": "audio/mpeg", "content-range": "bytes 2-5/10", "content-length": "4" } })
          : new Response(bytes, { headers: { "content-type": "audio/mpeg", "content-length": "10" } });
      }
      if (target.hostname === "cdn-images.dzcdn.net") {
        calls.push(`cover ${target.pathname}`);
        return new Response(Buffer.from([0xff, 0xd8, 0xff]), { headers: { "content-type": "image/jpeg" } });
      }
      if (target.hostname === "api.odesli.co") {
        calls.push(`songlink ${target.searchParams.get("url")}`);
        return songlink(target);
      }
      return realFetch(input, init);
    };
    database = await import("../src/db/index.ts");
    const { app } = await import("../src/app.ts");
    const { hash } = await import("../src/auth/secrets.ts");
    const { env } = await import("../src/config.ts");
    await migrate(database.db, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
    const query = (text, values) => database.pool.query(text, values);
    async function account(handle, role = "user") {
      const { rows: [user] } = await query(
        "INSERT INTO users (handle, role, approved_at) VALUES ($1, $2, now()) RETURNING id", [handle, role]);
      const { rows: [identity] } = await query(
        "INSERT INTO auth_identities (issuer, subject, user_id) VALUES ('https://test.invalid', $1, $2) RETURNING id",
        [handle, user.id]);
      const token = randomUUID();
      await query(
        "INSERT INTO auth_sessions (token_hash, identity_id, encrypted_tokens, refresh_after, expires_at) VALUES ($1, $2, 'unused', now() + interval '1 day', now() + interval '2 days')",
        [hash(token), identity.id]);
      return { id: user.id, cookie: `session=${token}` };
    }
    const alice = await account("alice");
    const bob = await account("bob");
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = (who, method, path, body, headers = {}) => realFetch(base + path, {
      method,
      headers: { Origin: "http://localhost:3000", ...(who ? { Cookie: who.cookie } : {}), "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const deezerCalls = () => calls.filter((entry) => entry.startsWith("/")).length;

    await t.test("search needs an approved account and pages through Deezer's offsets", async () => {
      assert.equal((await call(null, "GET", "/api/songs/search?q=daft")).status, 401);
      const first = await call(alice, "GET", "/api/songs/search?q=daft");
      assert.equal(first.status, 200);
      const page = await first.json();
      assert.deepEqual(page.items.map((item) => item.id), [1, 2]);
      assert.deepEqual(page.items[0], {
        id: 1, title: "Song 1", artist: "Artist 1", album: "The Album", coverMd5: md5("a"),
        duration: 200, explicit: false, hasPreview: true,
      });
      assert.equal(page.nextIndex, 3);
      const second = await (await call(alice, "GET", `/api/songs/search?q=daft&index=${page.nextIndex}`)).json();
      assert.equal(second.items.length, 2);
      assert.equal(second.nextIndex, null);
      assert.equal((await (await call(alice, "GET", "/api/songs/search?q=nothing")).json()).items.length, 0);
      assert.equal((await call(alice, "GET", "/api/songs/search?q=a&index=-1")).status, 400);
      assert.equal((await call(alice, "GET", `/api/songs/search?q=${"x".repeat(101)}`)).status, 400);
    });

    await t.test("an empty search lists the chart", async () => {
      const page = await (await call(alice, "GET", "/api/songs/search")).json();
      assert.equal(page.items[0].title, "Chart hit");
      assert.ok(calls.some((entry) => entry.startsWith("/chart/0/tracks")));
    });

    await t.test("repeated searches are answered from memory", async () => {
      await call(alice, "GET", "/api/songs/search?q=repeat");
      const before = deezerCalls();
      await call(bob, "GET", "/api/songs/search?q=Repeat");
      assert.equal(deezerCalls(), before);
    });

    await t.test("Deezer's quota error becomes a retryable answer", async () => {
      deezerQuota = true;
      try {
        const response = await call(alice, "GET", "/api/songs/search?q=quota");
        assert.equal(response.status, 503);
        assert.equal((await response.json()).error, "song_service_busy");
      } finally {
        deezerQuota = false;
      }
    });

    await t.test("selecting a song caches every field and later selections do not call Deezer", async () => {
      assert.equal((await call(null, "POST", "/api/songs/5/select")).status, 401);
      assert.equal((await call(alice, "POST", "/api/songs/404404/select")).status, 404);
      assert.equal((await call(alice, "POST", "/api/songs/abc/select")).status, 404);
      const before = deezerCalls();
      const response = await call(alice, "POST", "/api/songs/5/select");
      assert.equal(response.status, 200);
      const { song } = await response.json();
      assert.deepEqual(song, {
        id: 5, title: "Song 5", artist: "Artist 5", album: "The Album", coverMd5: md5("a"), duration: 200,
        explicit: false, hasPreview: true, deezerUrl: "https://www.deezer.com/track/5",
        links: { deezer: "https://www.deezer.com/track/5" }, linksResolved: false, linksPending: false,
      });
      assert.equal(deezerCalls(), before + 1);
      const { rows: [row] } = await query("SELECT *, release_date::text AS released FROM songs WHERE id = 5");
      assert.equal(row.isrc, "ISRC5");
      assert.equal(Number(row.artist_id), 7);
      assert.equal(Number(row.album_id), 11);
      assert.equal(row.released, "2001-03-12");
      assert.match(row.preview_url, /^https:\/\/cdnt-preview\.dzcdn\.net\//);
      assert.ok(row.preview_expires_at.getTime() > Date.now());
      await call(bob, "POST", "/api/songs/5/select");
      assert.equal(deezerCalls(), before + 1);
    });

    await t.test("covers and previews are served by the API, never straight from Deezer", async () => {
      const cover = await call(null, "GET", `/api/songs/covers/${md5("a")}?size=120`);
      assert.equal(cover.status, 200);
      assert.equal(cover.headers.get("content-type"), "image/jpeg");
      assert.match(cover.headers.get("cache-control"), /immutable/);
      assert.ok(calls.includes(`cover /images/cover/${md5("a")}/120x120-000000-80-0-0.jpg`));
      assert.equal((await call(null, "GET", `/api/songs/covers/${md5("a")}?size=7`)).status, 404);
      assert.equal((await call(null, "GET", "/api/songs/covers/not-a-hash")).status, 404);

      const whole = await call(null, "GET", "/api/songs/5/preview");
      assert.equal(whole.status, 200);
      assert.equal(whole.headers.get("content-type"), "audio/mpeg");
      assert.equal((await whole.text()).length, 10);
      const partial = await call(null, "GET", "/api/songs/5/preview", undefined, { Range: "bytes=2-5" });
      assert.equal(partial.status, 206);
      assert.equal(partial.headers.get("content-range"), "bytes 2-5/10");
      assert.equal(await partial.text(), "2345");
      assert.equal((await call(null, "GET", "/api/songs/999/preview")).status, 404);
    });

    await t.test("an expired preview link is renewed from Deezer before playing", async () => {
      await query("UPDATE songs SET preview_expires_at = now() - interval '1 minute', preview_url = 'https://cdnt-preview.dzcdn.net/old.mp3?exp=1' WHERE id = 5");
      const before = deezerCalls();
      const response = await call(null, "GET", "/api/songs/5/preview");
      assert.equal(response.status, 200);
      await response.arrayBuffer();
      assert.equal(deezerCalls(), before + 1);
      assert.ok(!calls.some((entry) => entry.includes("/old.mp3")));
      const { rows: [row] } = await query("SELECT preview_url, preview_expires_at FROM songs WHERE id = 5");
      assert.match(row.preview_url, /\/5\.mp3\?/);
      assert.ok(row.preview_expires_at.getTime() > Date.now());
    });

    await t.test("a track without a preview has nothing to play", async () => {
      const quiet = (await (await call(alice, "POST", "/api/songs/6/select")).json()).song;
      assert.equal(quiet.hasPreview, false);
      assert.equal((await call(null, "GET", "/api/songs/6/preview")).status, 404);
    });

    await t.test("posts carry the song, alone or with text, and retries stay idempotent", async () => {
      const unknown = await call(alice, "POST", "/api/posts", { content: "", songId: 12345 });
      assert.equal(unknown.status, 400);
      assert.equal((await unknown.json()).error, "invalid_song_selection");
      assert.equal((await call(alice, "POST", "/api/posts", { content: "" })).status, 400);

      const clientId = randomUUID();
      const created = await call(alice, "POST", "/api/posts", { content: "", songId: 5, clientId });
      assert.equal(created.status, 201);
      const { post } = await created.json();
      assert.equal(post.song?.id, 5);
      assert.equal(post.song.title, "Song 5");
      assert.deepEqual(post.song.links, { deezer: "https://www.deezer.com/track/5" });

      const retried = await call(alice, "POST", "/api/posts", { content: "", songId: 5, clientId });
      assert.equal(retried.status, 201);
      const other = await call(alice, "POST", "/api/posts", { content: "", songId: 6, clientId });
      assert.equal(other.status, 409);

      const withText = await call(alice, "POST", "/api/posts", { content: "this one slaps", songId: 5 });
      assert.equal(withText.status, 201);
      assert.equal((await withText.json()).post.song.id, 5);

      const feed = await (await call(bob, "GET", "/api/posts")).json();
      const listed = feed.posts.filter((entry) => entry.song);
      assert.equal(listed.length, 2);
      assert.ok(listed.every((entry) => entry.song.artist === "Artist 5"));
      assert.equal((await call(alice, "POST", "/api/posts", { content: "x", songId: "5" })).status, 400);
    });

    await t.test("quotes embed the quoted song", async () => {
      const { post: original } = await (await call(alice, "POST", "/api/posts", { content: "", songId: 5 })).json();
      const quote = await call(bob, "POST", "/api/posts", { content: "agreed", quotedPostId: original.id });
      assert.equal(quote.status, 201);
      const { post: quoted } = await quote.json();
      assert.equal(quoted.quote.post.song.id, 5);
      assert.equal(quoted.quote.post.song.title, "Song 5");
    });

    await t.test("drafts remember the song and refuse unknown ones", async () => {
      assert.equal((await call(alice, "POST", "/api/drafts", { songId: 4242 })).status, 400);
      const saved = await call(alice, "POST", "/api/drafts", { songId: 5 });
      assert.equal(saved.status, 201);
      const draft = await saved.json();
      assert.equal(draft.song.id, 5);
      assert.equal(draft.song.title, "Song 5");
      const listed = await (await call(alice, "GET", "/api/drafts")).json();
      assert.equal(listed.drafts.find((entry) => entry.id === draft.id).song.artist, "Artist 5");
      const cleared = await (await call(alice, "PUT", `/api/drafts/${draft.id}`, { content: "words", songId: null })).json();
      assert.equal(cleared.song, null);
    });

    await t.test("the post keeps its song when its text is edited", async () => {
      const { rows: [{ id }] } = await query("SELECT id FROM posts WHERE song_id = 5 AND content = '' LIMIT 1");
      const edited = await call(alice, "PATCH", `/api/posts/${id}`, { content: "now with words" });
      assert.ok(edited.status < 300, `edit answered ${edited.status}`);
      const { rows: [row] } = await query("SELECT song_id FROM posts WHERE id = $1", [id]);
      assert.equal(Number(row.song_id), 5);
      const { rows: [{ id: songOnly }] } = await query("SELECT id FROM posts WHERE song_id = 5 AND content = '' LIMIT 1");
      assert.equal((await call(alice, "PATCH", `/api/posts/${songOnly}`, { content: "" })).status, 200);
    });

    await t.test("a song cannot be deleted while a post uses it", async () => {
      await assert.rejects(query("DELETE FROM songs WHERE id = 5"), /foreign key/);
    });

    await t.test("links come from a paced queue that survives rate limits and reuses known answers", async () => {
      const { processSongLinkQueue } = await import("../src/song-link-queue.ts");
      const asked = () => calls.filter((entry) => entry.startsWith("songlink"));
      const open = () => query("UPDATE api_quotas SET available_at = now() - interval '1 second'");
      const due = (id) => query("UPDATE songs SET links_retry_at = now() - interval '1 second' WHERE id = $1", [id]);
      const stored = async (id) => (await query("SELECT * FROM songs WHERE id = $1", [id])).rows[0];
      const post = async (songId) => {
        const response = await call(alice, "POST", "/api/posts", { content: "", songId });
        assert.equal(response.status, 201);
        return (await response.json()).post;
      };

      await query("UPDATE songs SET links_source = 'songlink' WHERE id < 30");
      await call(alice, "POST", "/api/songs/30/select");
      assert.equal(asked().length, 0, "no key, no Songlink call");
      assert.equal((await (await call(alice, "GET", "/api/songs/30")).json()).song.linksPending, false);

      env.SONGLINK_API_KEY = "test-key";
      try {
        const picked = (await (await call(alice, "POST", "/api/songs/31/select")).json()).song;
        assert.equal(asked().length, 0, "selecting a song never asks Songlink");
        assert.deepEqual(picked.links, { deezer: "https://www.deezer.com/track/31" });
        assert.equal(picked.linksPending, true);
        assert.equal(await processSongLinkQueue(), false, "a song nobody posted is not worth a request");

        const mine = await post(31);
        assert.equal(mine.song.linksPending, true);
        assert.equal(mine.song.linksResolved, false);

        songlink = () => new Response("down", { status: 500 });
        await open();
        assert.equal(await processSongLinkQueue(), true);
        assert.equal(asked().length, 1);
        let row = await stored(31);
        assert.equal(row.links_source, "deezer");
        assert.equal(row.links_attempts, 1);
        assert.ok(row.links_retry_at.getTime() > Date.now() + 60_000, "an outage is retried later");
        await open();
        assert.equal(await processSongLinkQueue(), false, "the retry is not due yet");
        assert.equal(asked().length, 1);

        songlink = () => new Response("slow down", { status: 429, headers: { "retry-after": "900" } });
        await due(31);
        await open();
        assert.equal(await processSongLinkQueue(), true);
        assert.equal(asked().length, 2);
        row = await stored(31);
        assert.equal(row.links_attempts, 1, "a rate limit is not the song's fault");
        assert.ok(row.links_retry_at.getTime() > Date.now() + 800_000);
        const { rows: [quota] } = await query("SELECT available_at FROM api_quotas WHERE name = 'songlink'");
        assert.ok(quota.available_at.getTime() > Date.now() + 800_000, "every pod backs off");
        await due(31);
        assert.equal(await processSongLinkQueue(), false, "no request while the quota is held");
        assert.equal(asked().length, 2);
        assert.equal((await (await call(bob, "GET", "/api/songs/31")).json()).song.linksPending, true);

        songlink = () => new Response(JSON.stringify({
          links: {
            spotify: { url: "https://open.spotify.com/track/abc" },
            appleMusic: { url: "https://geo.music.apple.com/de/album/_/1?i=2" },
            soundcloud: { url: "https://evil.example/soundcloud.com/x" },
            tidal: { url: "javascript:alert(1)" },
            deezer: { url: "https://www.deezer.com/track/31" },
            amazonStore: { url: "https://amazon.com/dp/B000" },
            qobuz: { url: "https://www.qobuz.com/track/1" },
            googleStore: { url: "https://play.google.com/store/music/album?id=B1" },
            someNewService: { url: "https://new.example/track" },
          },
        }), { headers: { "content-type": "application/json", "x-ratelimit-remaining": "1" } });
        await open();
        assert.equal(await processSongLinkQueue(), true);
        assert.equal(asked().at(-1), "songlink https://www.deezer.com/track/31");
        const resolved = (await (await call(bob, "GET", "/api/songs/31")).json()).song;
        assert.equal(resolved.linksResolved, true);
        assert.equal(resolved.linksPending, false);
        assert.deepEqual(resolved.links, {
          spotify: "https://open.spotify.com/track/abc",
          appleMusic: "https://geo.music.apple.com/de/album/_/1?i=2",
          deezer: "https://www.deezer.com/track/31",
          amazonStore: "https://amazon.com/dp/B000",
        });
        const shown = await (await call(bob, "GET", `/api/posts/${mine.id}`)).json();
        assert.equal((shown.post ?? shown).song.links.spotify, "https://open.spotify.com/track/abc");

        await call(alice, "POST", "/api/songs/33/select");
        await query("UPDATE songs SET isrc = 'ISRC31' WHERE id = 33");
        await post(33);
        const before = asked().length;
        await open();
        await processSongLinkQueue();
        assert.equal(asked().length, before, "a recording with a known ISRC reuses its links");
        const adopted = (await (await call(bob, "GET", "/api/songs/33")).json()).song;
        assert.equal(adopted.linksResolved, true);
        assert.equal(adopted.links.spotify, "https://open.spotify.com/track/abc");
        assert.equal(adopted.links.deezer, "https://www.deezer.com/track/33");

        await call(alice, "POST", "/api/songs/34/select");
        await call(alice, "POST", "/api/songs/35/select");
        await post(34);
        await post(35);
        songlink = () => new Response("{}", { status: 404 });
        const paced = asked().length;
        await open();
        assert.equal(await processSongLinkQueue(), true);
        assert.equal(await processSongLinkQueue(), false, "one request per pacing slot");
        assert.equal(asked().length, paced + 1);

        for (let round = 0; round < 3; round += 1) {
          await query("UPDATE songs SET links_retry_at = now() - interval '1 second' WHERE links_source = 'deezer' AND id IN (34, 35)");
          await open();
          await processSongLinkQueue();
          await open();
          await processSongLinkQueue();
        }
        for (const id of [34, 35]) {
          const missing = await stored(id);
          assert.equal(missing.links_source, "songlink", "a song Songlink does not know stops being retried");
          assert.deepEqual(missing.links, { deezer: `https://www.deezer.com/track/${id}` });
        }

        songlink = () => new Response(JSON.stringify({ linksByPlatform: { spotify: { url: "https://open.spotify.com/track/old" } } }), { headers: { "content-type": "application/json" } });
        await call(alice, "POST", "/api/songs/32/select");
        const linked = await post(32);
        await open();
        await processSongLinkQueue();
        assert.equal((await stored(32)).links.spotify, "https://open.spotify.com/track/old");
        assert.equal((await call(alice, "GET", `/api/songs/${linked.song.id}`)).status, 200);
        assert.equal((await call(alice, "GET", "/api/songs/999999")).status, 404);
      } finally {
        delete env.SONGLINK_API_KEY;
      }
    });

    await t.test("staff can take a song off a post", async () => {
      const admin = await account("root", "admin");
      const ground = { ground: { type: "terms", ref: "5.7", facts: "Test decision" } };
      const staff = { Origin: "http://localhost:3200" };
      const { rows: [{ id: songOnly }] } = await query("SELECT id FROM posts WHERE song_id = 32 AND content = '' LIMIT 1");
      const refused = await call(admin, "DELETE", `/api/admin/posts/${songOnly}/attachments/song`, ground, staff);
      assert.equal(refused.status, 409, "a post must not be left empty");
      assert.equal((await call(alice, "DELETE", `/api/admin/posts/${songOnly}/attachments/song`, ground, staff)).status, 403);
      const { post: wordy } = await (await call(alice, "POST", "/api/posts", { content: "with words", songId: 32 })).json();
      const id = wordy.id;
      const removed = await call(admin, "DELETE", `/api/admin/posts/${id}/attachments/song`, ground, staff);
      assert.equal(removed.status, 204);
      const { rows: [row] } = await query("SELECT song_id FROM posts WHERE id = $1", [id]);
      assert.equal(row.song_id, null);
    });
  } finally {
    globalThis.fetch = realFetch;
    server?.close();
    await database?.pool.end();
    await connection.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await connection.end();
  }
});
