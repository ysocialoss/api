import { Router } from "express";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { AuthError } from "./auth/provider.ts";
import { requireApprovedUser } from "./auth/request.ts";
import { db } from "./db/index.ts";
import { songs, type SongLinks } from "./db/schema.ts";
import { coverHash, coverSizes, coverUrl, fetchTrack, searchTracks, type SearchResult } from "./deezer.ts";
import { resolveSongLinks, songLinksEnabled } from "./song-links.ts";

type SongRow = typeof songs.$inferSelect;

export type SongPayload = {
  id: number;
  title: string;
  artist: string;
  album: string | null;
  coverMd5: string | null;
  duration: number;
  explicit: boolean;
  hasPreview: boolean;
  deezerUrl: string;
  links: SongLinks;
  linksResolved: boolean;
};

export function songPayload(row: SongRow): SongPayload {
  return {
    id: row.id,
    title: row.title,
    artist: row.artist,
    album: row.album,
    coverMd5: row.coverMd5,
    duration: row.duration,
    explicit: row.explicit,
    hasPreview: row.previewUrl !== null,
    deezerUrl: row.deezerUrl,
    links: { ...row.links, deezer: row.deezerUrl },
    linksResolved: row.linksSource === "songlink",
  };
}

const metadataLifetime = 30 * 24 * 60 * 60_000;
const linksRetry = 24 * 60 * 60_000;
const previewMargin = 90_000;

const lookups = new Map<number, Promise<SongRow>>();
const refreshes = new Map<number, Promise<string | null>>();

async function cachedSong(id: number) {
  const [row] = await db.select().from(songs).where(eq(songs.id, id));
  return row;
}

async function storeTrack(id: number, cached: SongRow | undefined) {
  const track = await fetchTrack(id);
  if (!track) {
    if (cached) return cached;
    throw new AuthError(404, "song_not_found");
  }
  const [row] = await db
    .insert(songs)
    .values({ ...track, links: { deezer: track.deezerUrl } })
    .onConflictDoUpdate({
      target: songs.id,
      set: {
        title: track.title, artist: track.artist, artistId: track.artistId,
        album: track.album, albumId: track.albumId, coverMd5: track.coverMd5,
        duration: track.duration, explicit: track.explicit, isrc: track.isrc,
        releaseDate: track.releaseDate, deezerUrl: track.deezerUrl,
        previewUrl: track.previewUrl, previewExpiresAt: track.previewExpiresAt,
        links: sql`${songs.links} || ${JSON.stringify({ deezer: track.deezerUrl })}::jsonb`,
        fetchedAt: sql`now()`,
      },
    })
    .returning();
  return row;
}

async function withLinks(row: SongRow) {
  if (!songLinksEnabled() || row.linksSource === "songlink") return row;
  if (row.linksCheckedAt && Date.now() - row.linksCheckedAt.getTime() < linksRetry) return row;
  const resolved = await resolveSongLinks(row.deezerUrl);
  if (!resolved) return row;
  const found = Object.keys(resolved).length > 0;
  const [updated] = await db
    .update(songs)
    .set({
      linksCheckedAt: sql`now()`,
      ...(found ? { links: { ...resolved, deezer: row.deezerUrl }, linksSource: "songlink" } : {}),
    })
    .where(eq(songs.id, row.id))
    .returning();
  return updated ?? row;
}

export function selectSong(id: number): Promise<SongRow> {
  const running = lookups.get(id);
  if (running) return running;
  const started = (async () => {
    const cached = await cachedSong(id);
    const fresh = cached && Date.now() - cached.fetchedAt.getTime() < metadataLifetime
      ? cached
      : await storeTrack(id, cached);
    return withLinks(fresh);
  })().finally(() => lookups.delete(id));
  lookups.set(id, started);
  return started;
}

export async function refreshSongLinks(id: number) {
  const row = await cachedSong(id);
  if (!row) return null;
  return withLinks({ ...row, linksCheckedAt: null });
}

export async function songExists(id: number) {
  const [row] = await db.select({ id: songs.id }).from(songs).where(eq(songs.id, id));
  return Boolean(row);
}

function previewUrlFor(id: number, force = false): Promise<string | null> {
  const running = refreshes.get(id);
  if (running) return running;
  const started = (async () => {
    const cached = await cachedSong(id);
    if (!cached) throw new AuthError(404, "song_not_found");
    if (
      !force && cached.previewUrl && cached.previewExpiresAt &&
      cached.previewExpiresAt.getTime() - Date.now() > previewMargin
    ) return cached.previewUrl;
    const track = await fetchTrack(id);
    const previewUrl = track?.previewUrl ?? null;
    await db.update(songs)
      .set({ previewUrl, previewExpiresAt: track?.previewExpiresAt ?? null })
      .where(eq(songs.id, id));
    return previewUrl;
  })().finally(() => refreshes.delete(id));
  refreshes.set(id, started);
  return started;
}

const searchWindow = 10 * 60_000;
const searchLimit = 150;
const recentSearches = new Map<string, number[]>();

function searchLimited(userId: string, now: number) {
  const hits = (recentSearches.get(userId) ?? []).filter((time) => now - time < searchWindow);
  const limited = hits.length >= searchLimit;
  if (!limited) hits.push(now);
  recentSearches.set(userId, hits);
  if (recentSearches.size > 5000)
    for (const [key, times] of recentSearches) if (!times.some((time) => now - time < searchWindow)) recentSearches.delete(key);
  return limited;
}

const searchCache = new Map<string, { at: number; value: { items: SearchResult[]; nextIndex: number | null } }>();
const searchCacheLimit = 300;

async function cachedSearch(query: string, index: number) {
  const key = `${index}:${query.toLowerCase()}`;
  const hit = searchCache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  const value = await searchTracks(query, index);
  searchCache.set(key, { at: Date.now(), value });
  if (searchCache.size > searchCacheLimit) searchCache.delete(searchCache.keys().next().value as string);
  return value;
}

const songId = z.string().regex(/^[1-9]\d{0,14}$/).transform(Number);
const maxMediaBytes = 4 * 1024 * 1024;

const router = Router();

router.get("/search", async (req, res) => {
  const user = await requireApprovedUser(req);
  const input = z.strictObject({
    q: z.string().trim().max(100).default(""),
    index: z.string().regex(/^\d{1,4}$/).transform(Number).default(0),
  }).safeParse(req.query);
  if (!input.success) throw new AuthError(400, "invalid_search");
  if (searchLimited(user.id, Date.now())) throw new AuthError(429, "song_search_limit");
  res.set("Cache-Control", "no-store");
  res.json(await cachedSearch(input.data.q, input.data.index));
});

router.post("/:id/select", async (req, res) => {
  await requireApprovedUser(req);
  const id = songId.safeParse(req.params.id);
  if (!id.success) throw new AuthError(404, "song_not_found");
  res.set("Cache-Control", "no-store");
  res.json({ song: songPayload(await selectSong(id.data)) });
});

router.get("/covers/:hash", async (req, res) => {
  const hash = coverHash.safeParse(req.params.hash);
  const size = z.coerce.number().int().refine((value) => (coverSizes as readonly number[]).includes(value))
    .default(250).safeParse(req.query.size);
  if (!hash.success || !size.success) throw new AuthError(404, "cover_not_found");
  let upstream: Response;
  try {
    upstream = await fetch(coverUrl(hash.data, size.data), {
      redirect: "error",
      headers: { Accept: "image/*", "User-Agent": "YSocial Media Proxy" },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new AuthError(502, "cover_unavailable");
  }
  const type = upstream.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
  const length = Number(upstream.headers.get("content-length") ?? 0);
  if (!upstream.ok || !upstream.body || !type.startsWith("image/") || length > maxMediaBytes) {
    await upstream.body?.cancel();
    throw new AuthError(upstream.status === 404 ? 404 : 502, "cover_unavailable");
  }
  const body = Buffer.from(await upstream.arrayBuffer());
  if (body.length > maxMediaBytes) throw new AuthError(502, "cover_unavailable");
  res.set({
    "Content-Type": type,
    "Cache-Control": "public, max-age=2592000, immutable",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
  });
  res.send(body);
});

async function openPreview(url: string, range: string | undefined) {
  try {
    return await fetch(url, {
      redirect: "error",
      headers: {
        Accept: "audio/*",
        "User-Agent": "YSocial Media Proxy",
        ...(range && /^bytes=\d*-\d*$/.test(range) ? { Range: range } : {}),
      },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new AuthError(502, "preview_unavailable");
  }
}

router.get("/:id/preview", async (req, res) => {
  const id = songId.safeParse(req.params.id);
  if (!id.success) throw new AuthError(404, "song_not_found");
  let url = await previewUrlFor(id.data);
  if (!url) throw new AuthError(404, "preview_unavailable");
  let upstream = await openPreview(url, req.get("range"));
  if (upstream.status === 401 || upstream.status === 403 || upstream.status === 404) {
    await upstream.body?.cancel();
    url = await previewUrlFor(id.data, true);
    if (!url) throw new AuthError(404, "preview_unavailable");
    upstream = await openPreview(url, req.get("range"));
  }
  const type = upstream.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
  if ((upstream.status !== 200 && upstream.status !== 206) || !upstream.body || !type.startsWith("audio/")) {
    await upstream.body?.cancel();
    throw new AuthError(502, "preview_unavailable");
  }
  res.status(upstream.status);
  res.set({
    "Content-Type": type,
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=86400",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
  });
  for (const header of ["content-length", "content-range"]) {
    const value = upstream.headers.get(header);
    if (value) res.set(header, value);
  }
  const body = Readable.fromWeb(upstream.body as NodeReadableStream);
  res.on("close", () => body.destroy());
  body.on("error", () => res.destroy());
  body.pipe(res);
});

export default router;
