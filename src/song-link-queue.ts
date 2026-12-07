import { sql } from "drizzle-orm";
import { env } from "./config.ts";
import { db } from "./db/index.ts";
import { fetchSongLinks, songLinksEnabled, type SongLinksAnswer } from "./song-links.ts";

const quotaName = "songlink";
const leaseSeconds = 10 * 60;
const missingAttempts = 3;
const hour = 3600;

type Claimed = { id: number; deezerUrl: string; attempts: number };

const spacingSeconds = () => Math.ceil(60 / env.SONGLINK_REQUESTS_PER_MINUTE) + 1;

export async function adoptKnownLinks(songId?: number) {
  await db.execute(sql`
    UPDATE songs s SET
      links = donor.links || jsonb_build_object('deezer', s.deezer_url),
      links_source = 'songlink',
      links_checked_at = now(),
      links_retry_at = NULL
    FROM (
      SELECT DISTINCT ON (isrc) isrc, links FROM songs
      WHERE links_source = 'songlink' AND isrc IS NOT NULL AND links <> '{}'::jsonb
      ORDER BY isrc, links_checked_at DESC NULLS LAST
    ) donor
    WHERE s.links_source = 'deezer' AND s.isrc = donor.isrc
      AND (${songId ?? null}::bigint IS NULL OR s.id = ${songId ?? null}::bigint)`);
}

async function claimNext(): Promise<Claimed | null> {
  return db.transaction(async (tx) => {
    const found = await tx.execute<{ id: string; deezer_url: string; links_attempts: number }>(sql`
      SELECT s.id, s.deezer_url, s.links_attempts FROM songs s
      WHERE s.links_source = 'deezer'
        AND (s.links_retry_at IS NULL OR s.links_retry_at <= now())
        AND EXISTS (SELECT 1 FROM posts p WHERE p.song_id = s.id)
      ORDER BY s.links_attempts, (SELECT max(p.created_at) FROM posts p WHERE p.song_id = s.id) DESC
      LIMIT 1
      FOR UPDATE OF s SKIP LOCKED`);
    const row = found.rows[0];
    if (!row) return null;
    const slot = await tx.execute(sql`
      UPDATE api_quotas SET available_at = now() + ${spacingSeconds()}::double precision * interval '1 second'
      WHERE name = ${quotaName} AND available_at <= now()
      RETURNING name`);
    if (slot.rows.length === 0) return null;
    await tx.execute(sql`
      UPDATE songs SET links_retry_at = now() + ${leaseSeconds}::double precision * interval '1 second'
      WHERE id = ${row.id}`);
    return { id: Number(row.id), deezerUrl: row.deezer_url, attempts: row.links_attempts };
  });
}

async function holdQuota(seconds: number) {
  await db.execute(sql`
    UPDATE api_quotas SET available_at = GREATEST(available_at, now() + ${seconds}::double precision * interval '1 second')
    WHERE name = ${quotaName}`);
}

async function retryLater(song: Claimed, seconds: number, countAttempt: boolean) {
  await db.execute(sql`
    UPDATE songs SET
      links_retry_at = now() + ${seconds}::double precision * interval '1 second',
      links_checked_at = now(),
      links_attempts = links_attempts + ${countAttempt ? 1 : 0}
    WHERE id = ${song.id} AND links_source = 'deezer'`);
}

async function resolve(song: Claimed, links: Record<string, string | undefined>) {
  await db.execute(sql`
    UPDATE songs SET
      links = ${JSON.stringify(links)}::jsonb || jsonb_build_object('deezer', deezer_url),
      links_source = 'songlink',
      links_checked_at = now(),
      links_retry_at = NULL,
      links_attempts = links_attempts + 1
    WHERE id = ${song.id}`);
}

async function record(song: Claimed, answer: SongLinksAnswer) {
  if (answer.kind === "links") {
    await resolve(song, answer.links);
    if (answer.resetsIn !== null) await holdQuota(answer.resetsIn);
  } else if (answer.kind === "limited") {
    await holdQuota(answer.retryAfter);
    await retryLater(song, answer.retryAfter, false);
    console.warn({ event: "songlink_rate_limited", retryAfter: answer.retryAfter });
  } else if (answer.kind === "rejected") {
    await holdQuota(hour);
    await retryLater(song, hour, false);
    console.error({ event: "songlink_key_rejected" });
  } else if (answer.kind === "missing") {
    if (song.attempts + 1 >= missingAttempts) await resolve(song, {});
    else await retryLater(song, (song.attempts + 1) * 6 * hour, true);
  } else {
    await retryLater(song, Math.min(6 * hour, 300 * 2 ** Math.min(song.attempts, 8)), true);
  }
}

export async function processSongLinkQueue() {
  if (!songLinksEnabled()) return false;
  await adoptKnownLinks();
  const song = await claimNext();
  if (!song) return false;
  await record(song, await fetchSongLinks(song.deezerUrl));
  return true;
}

export function startSongLinks() {
  if (!songLinksEnabled()) return () => {};
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await processSongLinkQueue();
    } catch {
      console.error({ event: "songlink_worker_unavailable" });
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), 5000);
  timer.unref();
  return () => clearInterval(timer);
}
