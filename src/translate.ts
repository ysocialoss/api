import { createHash } from "node:crypto";
import { z } from "zod";
import { AuthError } from "./auth/provider.ts";
import { env } from "./config.ts";

const maxLength = 5000;
const cacheLimit = 500;
const cacheLifetime = 60 * 60_000;
const rateWindow = 10 * 60_000;
const rateLimit = 40;
const concurrency = 6;

const target = z.string().trim().toLowerCase().regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/).transform((value) => value.split("-")[0]);
export const translateInput = z.strictObject({ target });

const answer = z.object({
  translatedText: z.string(),
  detectedLanguage: z.object({ language: z.string() }).optional(),
});

export type Translation = { text: string; source: string | null; target: string; translated: boolean };

const cache = new Map<string, { value: Translation; at: number }>();
const recent = new Map<string, number[]>();
let running = 0;

export const translationEnabled = () => Boolean(env.TRANSLATE_URL);

function limited(userId: string, now: number) {
  const hits = (recent.get(userId) ?? []).filter((time) => now - time < rateWindow);
  if (hits.length >= rateLimit) {
    recent.set(userId, hits);
    return true;
  }
  hits.push(now);
  recent.set(userId, hits);
  if (recent.size > 5000) for (const [key, times] of recent) if (!times.some((time) => now - time < rateWindow)) recent.delete(key);
  return false;
}

export async function translateText(text: string, language: string, userId: string): Promise<Translation> {
  if (!env.TRANSLATE_URL) throw new AuthError(503, "translate_unavailable");
  const body = text.slice(0, maxLength);
  const key = `${language}:${createHash("sha256").update(body).digest("hex")}`;
  const now = Date.now();
  const cached = cache.get(key);
  if (cached && now - cached.at < cacheLifetime) {
    cache.delete(key);
    cache.set(key, cached);
    return cached.value;
  }
  if (limited(userId, now)) throw new AuthError(429, "translate_limit");
  if (running >= concurrency) throw new AuthError(503, "translate_busy");
  running += 1;
  try {
    const response = await fetch(new URL("/translate", env.TRANSLATE_URL), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        q: body, source: "auto", target: language, format: "text",
        ...(env.TRANSLATE_API_KEY ? { api_key: env.TRANSLATE_API_KEY } : {}),
      }),
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
    });
    if (response.status === 400) throw new AuthError(422, "translate_unsupported");
    if (response.status === 429) throw new AuthError(503, "translate_busy");
    if (!response.ok) throw new Error("Translation failed");
    const parsed = answer.parse(await response.json());
    const source = parsed.detectedLanguage?.language ?? null;
    const value: Translation = {
      text: parsed.translatedText, source, target: language,
      translated: source !== language && parsed.translatedText !== body,
    };
    cache.set(key, { value, at: now });
    if (cache.size > cacheLimit) cache.delete(cache.keys().next().value as string);
    return value;
  } catch (error) {
    if (error instanceof AuthError) throw error;
    throw new AuthError(502, "translate_unavailable");
  } finally {
    running -= 1;
  }
}
