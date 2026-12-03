import { z } from "zod";
import { env } from "./config.ts";
import type { SongLinks } from "./db/schema.ts";

const inFlightLimit = 4;
let inFlight = 0;

const under = (suffix: string) => (host: string) => host === suffix || host.endsWith(`.${suffix}`);
const prefixed = (prefix: string) => (host: string) => host.startsWith(prefix);

const providerHosts: Record<string, (host: string) => boolean> = {
  spotify: under("open.spotify.com"),
  appleMusic: under("music.apple.com"),
  soundcloud: under("soundcloud.com"),
  qobuz: under("qobuz.com"),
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
  spinrilla: under("spinrilla.com"),
  itunes: (host) => host === "itunes.apple.com" || host === "music.apple.com" || host.endsWith(".music.apple.com"),
  amazonStore: prefixed("www.amazon."),
  googleStore: under("play.google.com"),
  google: under("play.google.com"),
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
  linksByPlatform: z.record(z.string(), z.object({ url: z.string() })),
});

export async function resolveSongLinks(deezerUrl: string): Promise<SongLinks | null> {
  const key = env.SONGLINK_API_KEY;
  if (!key || inFlight >= inFlightLimit) return null;
  inFlight += 1;
  try {
    const url = new URL("https://api.song.link/v1-alpha.1/links");
    url.search = new URLSearchParams({ url: deezerUrl, key, songIfSingle: "true" }).toString();
    const response = await fetch(url, {
      redirect: "error",
      headers: { Accept: "application/json", "User-Agent": "YSocial Song Links" },
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const answer = answerSchema.parse(await response.json());
    const links: SongLinks = {};
    for (const [provider, entry] of Object.entries(answer.linksByPlatform)) {
      const safe = safeProviderUrl(provider, entry.url);
      if (safe) links[provider] = safe;
    }
    return links;
  } catch {
    return null;
  } finally {
    inFlight -= 1;
  }
}
