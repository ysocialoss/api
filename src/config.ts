import { config } from "dotenv";
import { z } from "zod";
import { r2ConfigSchema } from "./storage/r2-config.ts";
import { pushConfigSchema } from "./push-config.ts";

config({ path: new URL("../.env", import.meta.url), quiet: true });

const blank = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

export const env = z
  .object({
    KLIPY_API_KEY: z.string().optional(),
    TRANSLATE_URL: blank(z.url({ protocol: /^https?$/ })),
    TRANSLATE_API_KEY: blank(z.string()),
    SONGLINK_API_KEY: blank(z.string()),
    SONGLINK_REQUESTS_PER_MINUTE: z.coerce.number().int().min(1).max(600).default(2),
    DEEZER_REQUESTS_PER_WINDOW: z.coerce.number().int().min(2).max(1000).default(15),
    NSFW_CHECK_URL: z.url({ protocol: /^https?$/ }).optional(),
    R2: z.preprocess(() => process.env, r2ConfigSchema),
    PUSH: z.preprocess(() => process.env, pushConfigSchema),
    DATABASE_URL: z
      .url()
      .refine(
        (value) =>
          ["postgres:", "postgresql:"].includes(new URL(value).protocol),
        {
          message: "DATABASE_URL must be a PostgreSQL URL",
        },
      ),
    APP_ORIGIN: z
      .url()
      .default("http://localhost:3000")
      .transform((value) => new URL(value).origin),
    ADMIN_ORIGIN: z
      .url()
      .refine((value) => ["http:", "https:"].includes(new URL(value).protocol))
      .transform((value) => new URL(value).origin)
      .optional(),
    // Native app sign-in redirects (e.g. ysocial://auth/callback), comma-separated. Only these
    // may receive login codes; leave empty to disable app login.
    APP_REDIRECT_URIS: z
      .string()
      .default("")
      .transform((value) => value.split(",").map((uri) => uri.trim()).filter(Boolean))
      .pipe(z.array(z.url().refine((uri) => {
        const url = new URL(uri);
        return !["javascript:", "data:", "file:"].includes(url.protocol) && !url.search && !url.hash;
      }, { message: "APP_REDIRECT_URIS entries must be app URLs without query or fragment" }))),
    INVITES_PER_USER: z.coerce.number().int().min(0).max(1000).default(5),
    CNS_CLIENT_ID: z.string().min(1).default("ysocial"),
    CNS_DISCOVERY_URL: z
      .url()
      .default("https://api.cns.ad/.well-known/openid-configuration"),
    CNS_LOGIN_URL: z.url().default("https://accounts.cns.ad/login"),
    CNS_API_ORIGIN: z.url().default("https://api.cns.ad"),
    CNS_WEBHOOK_SECRET: blank(z.string().min(1)),
    GITHUB_CLIENT_ID: z.string().optional(),
    GITHUB_CLIENT_SECRET: z.string().optional(),
    GITHUB_PUBLIC_READ_TOKEN: z.string().optional(),
    DISCORD_CLIENT_ID: z.string().optional(),
    DISCORD_CLIENT_SECRET: z.string().optional(),
    TWITCH_CLIENT_ID: z.string().optional(),
    TWITCH_CLIENT_SECRET: z.string().optional(),
    STEAM_API_KEY: z.string().optional(),
    DOMAIN_CONNECT_PRIVATE_KEY: z.string().optional(),
    SESSION_ENCRYPTION_KEY: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z
        .string()
        .regex(/^[a-fA-F0-9]{64}$/)
        .optional(),
    ),
    OPERATOR_NAME: blank(z.string().trim().min(1)),
    OPERATOR_ADDRESS: blank(z.string().trim().min(1)),
    OPERATOR_EMAIL: blank(z.email()),
    PRIVACY_EMAIL: blank(z.email()),
    ABUSE_EMAIL: blank(z.email()),
    PHOTODNA_URL: blank(z.url({ protocol: /^https?$/ })),
    PHOTODNA_KEY: blank(z.string().min(1)),
    // Memory-heavy image work (one large photo is ~120-170 MiB) runs this many jobs at a time per replica;
    // others wait in a bounded queue and get 429 post_image_busy when it is full or they wait too long.
    IMAGE_WORK_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(1),
    IMAGE_WORK_QUEUE: z.coerce.number().int().min(0).max(64).default(8),
    IMAGE_WORK_WAIT_MS: z.coerce.number().int().min(0).max(120_000).default(20_000),
    LIVEKIT_URL: blank(z.url({ protocol: /^wss?$/ })),
    LIVEKIT_API_URL: blank(z.url({ protocol: /^https?$/ })),
    LIVEKIT_API_KEY: blank(z.string().min(1)),
    LIVEKIT_API_SECRET: blank(z.string().min(32)),
    VOICE_CHAT_MAX_PARTICIPANTS: z.coerce.number().int().min(2).max(500).default(50),
    TRUST_PROXY: blank(z.string()),
    CLIENT_IP_HEADER: blank(z.string().regex(/^[A-Za-z0-9-]+$/)),
    // shared across replicas through the rate_limits table. false turns every limit off.
    RATE_LIMITS_ENABLED: z.stringbool().default(true),
    RATE_LIMIT_IP_PER_MINUTE: z.coerce.number().int().min(1).default(600),
    // set on staging so unreleased changelog entries show as "coming soon".
    CHANGELOG_SHOW_UNRELEASED: z.stringbool().default(false),
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(3100),
    // per replica. keep replicas * DATABASE_POOL_MAX below max_connections.
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    DATABASE_STATEMENT_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .default(30_000),
    LIVE_MAX_STREAMS: z.coerce.number().int().min(0).default(2000),
    SHUTDOWN_DRAIN_MS: z.coerce.number().int().min(0).max(60_000).default(0),
    SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1000).default(20_000),
  })
  .parse(process.env);

if (
  env.NODE_ENV === "production" &&
  (!env.APP_ORIGIN.startsWith("https:") || !env.SESSION_ENCRYPTION_KEY)
) {
  throw new Error(
    "Production requires an HTTPS APP_ORIGIN and SESSION_ENCRYPTION_KEY",
  );
}

if (env.LIVEKIT_URL && (!env.LIVEKIT_API_KEY || !env.LIVEKIT_API_SECRET)) {
  throw new Error("LIVEKIT_URL needs LIVEKIT_API_KEY and LIVEKIT_API_SECRET");
}

if (env.NODE_ENV === "production" && env.LIVEKIT_URL && !env.LIVEKIT_URL.startsWith("wss:")) {
  throw new Error("Production requires a wss:// LIVEKIT_URL");
}

if (env.NODE_ENV === "production" && env.ADMIN_ORIGIN && !env.ADMIN_ORIGIN.startsWith("https:")) {
  throw new Error("Production requires an HTTPS ADMIN_ORIGIN");
}

if (
  env.NODE_ENV === "production" &&
  [env.CNS_DISCOVERY_URL, env.CNS_LOGIN_URL, env.CNS_API_ORIGIN].some(
    (value) => !value.startsWith("https:"),
  )
) {
  throw new Error("Production CNS endpoints must use HTTPS");
}

