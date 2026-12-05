import { z } from "zod";
import { AuthError } from "./auth/provider.ts";
import { env } from "./config.ts";

const apiOrigin = "https://api.deezer.com";
const coverOrigin = "https://cdn-images.dzcdn.net";
export const pageSize = 25;
export const coverSizes = [56, 120, 250, 500] as const;

const windowMs = 5000;
const searchShare = 0.7;
const maxInFlight = 6;
const recent: number[] = [];
let inFlight = 0;

const md5 = z.string().regex(/^[a-f0-9]{32}$/);
export const coverHash = md5;

const trackSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().trim().min(1),
  duration: z.number().int().nonnegative().catch(0),
  explicit_lyrics: z.boolean().catch(false),
  isrc: z.string().trim().min(1).max(32).optional().catch(undefined),
  release_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  preview: z.string().optional().catch(undefined),
  md5_image: z.string().optional().catch(undefined),
  artist: z.object({ id: z.number().int().optional().catch(undefined), name: z.string().trim().min(1) }),
  album: z.object({
    id: z.number().int().optional().catch(undefined),
    title: z.string().trim().optional().catch(undefined),
    md5_image: z.string().optional().catch(undefined),
  }).optional().catch(undefined),
});

export type DeezerTrack = {
  id: number;
  title: string;
  artist: string;
  artistId: number | null;
  album: string | null;
  albumId: number | null;
  coverMd5: string | null;
  duration: number;
  explicit: boolean;
  isrc: string | null;
  releaseDate: string | null;
  deezerUrl: string;
  previewUrl: string | null;
  previewExpiresAt: Date | null;
};

export type SearchResult = Pick<
  DeezerTrack,
  "id" | "title" | "artist" | "album" | "coverMd5" | "duration" | "explicit"
> & { hasPreview: boolean };

const previewHost = (host: string) => host === "dzcdn.net" || host.endsWith(".dzcdn.net");

export function previewExpiry(url: string, now = Date.now()) {
  const exp = /[?&~]exp=(\d{9,11})/.exec(url)?.[1];
  return new Date(exp ? Number(exp) * 1000 : now + 5 * 60_000);
}

function previewOf(raw: string | undefined) {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && previewHost(url.hostname) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function toTrack(raw: z.infer<typeof trackSchema>): DeezerTrack {
  const coverMd5 = [raw.album?.md5_image, raw.md5_image].find((value) => md5.safeParse(value).success) ?? null;
  const previewUrl = previewOf(raw.preview);
  return {
    id: raw.id,
    title: raw.title.slice(0, 300),
    artist: raw.artist.name.slice(0, 200),
    artistId: raw.artist.id ?? null,
    album: raw.album?.title ? raw.album.title.slice(0, 300) : null,
    albumId: raw.album?.id ?? null,
    coverMd5,
    duration: raw.duration,
    explicit: raw.explicit_lyrics,
    isrc: raw.isrc ?? null,
    releaseDate: raw.release_date ?? null,
    deezerUrl: `https://www.deezer.com/track/${raw.id}`,
    previewUrl,
    previewExpiresAt: previewUrl ? previewExpiry(previewUrl) : null,
  };
}

async function request(path: string, params: Record<string, string | number>, browsing = false) {
  const now = Date.now();
  while (recent.length && now - recent[0] >= windowMs) recent.shift();
  const allowed = Math.max(1, Math.floor(env.DEEZER_REQUESTS_PER_WINDOW * (browsing ? searchShare : 1)));
  if (recent.length >= allowed || inFlight >= maxInFlight) throw new AuthError(503, "song_service_busy");
  recent.push(now);
  inFlight += 1;
  try {
    const url = new URL(path, apiOrigin);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
    const response = await fetch(url, {
      redirect: "error",
      headers: { Accept: "application/json", "User-Agent": "YSocial Song Lookup" },
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 429) throw new AuthError(503, "song_service_busy");
    if (!response.ok) throw new Error(`Deezer answered ${response.status}`);
    const body: unknown = await response.json();
    const error = z.object({ error: z.object({ code: z.number().optional(), type: z.string().optional() }) }).safeParse(body);
    if (error.success) {
      if (error.data.error.code === 800) return null;
      if (error.data.error.code === 4 || error.data.error.code === 700) throw new AuthError(503, "song_service_busy");
      throw new Error("Deezer rejected the request");
    }
    return body;
  } catch (error) {
    if (error instanceof AuthError) throw error;
    throw new AuthError(503, "song_service_unavailable");
  } finally {
    inFlight -= 1;
  }
}

const listSchema = z.object({
  data: z.array(z.unknown()),
  total: z.number().int().nonnegative().optional(),
  next: z.string().optional(),
});

export async function searchTracks(query: string, index: number) {
  const body = query
    ? await request("/search/track", { q: query, index, limit: pageSize }, true)
    : await request("/chart/0/tracks", { index, limit: pageSize }, true);
  const list = listSchema.safeParse(body);
  if (!list.success) throw new AuthError(503, "song_service_unavailable");
  const items: SearchResult[] = list.data.data.flatMap((entry) => {
    const parsed = trackSchema.safeParse(entry);
    if (!parsed.success) return [];
    const track = toTrack(parsed.data);
    return [{
      id: track.id, title: track.title, artist: track.artist, album: track.album,
      coverMd5: track.coverMd5, duration: track.duration, explicit: track.explicit,
      hasPreview: track.previewUrl !== null,
    }];
  });
  const advanced = index + list.data.data.length;
  const more = list.data.next !== undefined && list.data.data.length > 0 &&
    (list.data.total === undefined || advanced < list.data.total);
  return { items, nextIndex: more ? advanced : null };
}

export async function fetchTrack(id: number): Promise<DeezerTrack | null> {
  const body = await request(`/track/${id}`, {});
  if (body === null) return null;
  const parsed = trackSchema.safeParse(body);
  if (!parsed.success) throw new AuthError(503, "song_service_unavailable");
  return toTrack(parsed.data);
}

export function coverUrl(hash: string, size: number) {
  return `${coverOrigin}/images/cover/${hash}/${size}x${size}-000000-80-0-0.jpg`;
}
