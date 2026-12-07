import { z } from "zod";
import { env } from "./config.ts";
import type { SongLinks } from "./db/schema.ts";

const under = (suffix: string) => (host: string) => host === suffix || host.endsWith(`.${suffix}`);
const prefixed = (prefix: string) => (host: string) => host.startsWith(prefix);

const providerHosts: Record<string, (host: string) => boolean> = {
  spotify: under("open.spotify.com"),
  appleMusic: under("music.apple.com"),
  soundcloud: under("soundcloud.com"),
  deezer: under("deezer.com"),
  tidal: under("tidal.com"),
  youtubeMusic: under("music.youtube.com"),
  amazonMusic: prefixed("music.amazon."),
  youtube: under("youtube.com"),
  pandora: under("pandora.com"),
  napster: under("napster.com"),
  yandex: prefixed("music.yandex."),
  anghami: under("anghami.com"),
  boomplay: under("boomplay.com"),
  audius: under("audius.co"),
  audiomack: under("audiomack.com"),
  itunes: (host) => host === "itunes.apple.com" || host === "music.apple.com" || host.endsWith(".music.apple.com"),
  amazonStore: (host) => /^(www\.)?amazon\.[a-z.]+$/.test(host),
};

export const songLinksEnabled = () => Boolean(env.SONGLINK_API_KEY);

export function safeProviderUrl(provider: string, raw: unknown) {
  const allowed = providerHosts[provider];
  if (!allowed || typeof raw !== "string") return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password && allowed(url.hostname) ? url.href : null;
  } catch {
    return null;
  }
}

const answerSchema = z.object({
  links: z.record(z.string(), z.object({ url: z.string() })).optional(),
  linksByPlatform: z.record(z.string(), z.object({ url: z.string() })).optional(),
});

export type SongLinksAnswer =
  | { kind: "links"; links: SongLinks; resetsIn: number | null }
  | { kind: "limited"; retryAfter: number }
  | { kind: "missing" }
  | { kind: "rejected" }
  | { kind: "unavailable" };

const minBackoff = 60;
const maxBackoff = 2 * 60 * 60;
const defaultBackoff = 10 * 60;

function seconds(value: string | null) {
  if (!value) return null;
  const number = Number(value);
  if (Number.isFinite(number) && number >= 0) return number;
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, (date - Date.now()) / 1000);
}

export function backoffSeconds(headers: Headers) {
  const hinted = seconds(headers.get("retry-after")) ?? seconds(headers.get("x-ratelimit-reset"));
  return Math.min(maxBackoff, Math.max(minBackoff, Math.ceil(hinted ?? defaultBackoff)));
}

export async function fetchSongLinks(deezerUrl: string): Promise<SongLinksAnswer> {
  const key = env.SONGLINK_API_KEY;
  if (!key) return { kind: "unavailable" };
  try {
    const url = new URL("https://api.odesli.co/matches");
    url.search = new URLSearchParams({ url: deezerUrl, key }).toString();
    const response = await fetch(url, {
      redirect: "error",
      headers: { Accept: "application/json", "User-Agent": "YSocial Song Links" },
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 429) {
      await response.body?.cancel();
      return { kind: "limited", retryAfter: backoffSeconds(response.headers) };
    }
    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel();
      return { kind: "rejected" };
    }
    if (response.status === 400 || response.status === 404) {
      await response.body?.cancel();
      return { kind: "missing" };
    }
    if (!response.ok) {
      await response.body?.cancel();
      return { kind: "unavailable" };
    }
    const answer = answerSchema.parse(await response.json());
    const links: SongLinks = {};
    for (const [provider, entry] of Object.entries(answer.links ?? answer.linksByPlatform ?? {})) {
      const safe = safeProviderUrl(provider, entry.url);
      if (safe) links[provider] = safe;
    }
    const remaining = Number(response.headers.get("x-ratelimit-remaining"));
    const reset = seconds(response.headers.get("x-ratelimit-reset"));
    const exhausted = response.headers.has("x-ratelimit-remaining") && remaining <= 0;
    return { kind: "links", links, resetsIn: exhausted && reset !== null ? Math.min(maxBackoff, Math.ceil(reset)) : null };
  } catch {
    return { kind: "unavailable" };
  }
}
