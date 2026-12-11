# ysocial API

[![ci](https://github.com/ysocialoss/api/actions/workflows/ci.yml/badge.svg)](https://github.com/ysocialoss/api/actions/workflows/ci.yml)

> *The HTTP API behind ysocial: accounts, feed, posts, direct messages, moderation and background jobs.*

The API is a Node 24 and TypeScript service built on Express 5 and PostgreSQL (through Drizzle). The web client, the admin dashboard and the Android app all talk to it.

Full documentation lives at [docs.ysocial.cc](https://docs.ysocial.cc).


## Highlights

- One service for sign-in, onboarding, feed, posts, polls, profiles, direct messages and notifications
- Runs as a small, unprivileged Docker image with a separate migration image
- Optional features stay off until configured: translation, voice chats, songs, GIFs, push
- Background workers on every pod (image placeholders, song links, voice chat sync) that share limits through the database
- Machine-readable error strings that clients turn into traceable `YS-xxxx` codes ([error code reference](https://docs.ysocial.cc/reference/error-codes))


## Overview

The API listens on port 3100. It stores everything in PostgreSQL, keeps media in Cloudflare R2, and calls out to a few optional services:

| Service | Used for | Turned on by |
| --- | --- | --- |
| [nsfwcheck](https://git.ysocial.cc/nsfwcheck) | Screening uploaded images | `NSFW_CHECK_URL` |
| [LibreTranslate](https://github.com/LibreTranslate/LibreTranslate) | Translating public posts | `TRANSLATE_URL` |
| [LiveKit](https://livekit.io) | Live voice chats | `LIVEKIT_URL` |
| Deezer and Odesli | Songs on posts | always on, Odesli needs `SONGLINK_API_KEY` |
| KLIPY | GIF search | `KLIPY_API_KEY` |

Start from [`env.sample`](./env.sample). R2 storage is configured with `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. See the [environment reference](https://docs.ysocial.cc/reference/environment) for every variable.


## Usage

Start the API for local development (needs a reachable PostgreSQL in `DATABASE_URL`):

```sh
pnpm install
cp env.sample .env
pnpm db:migrate
pnpm dev
```

`pnpm dev:fakes` starts it with fake R2 storage, so no Cloudflare account is needed.

Common scripts:

| Script | What it does |
| --- | --- |
| `pnpm dev` | Start with file watching and the inspector |
| `pnpm start` | Start without watching |
| `pnpm test` | Run all tests in `tests/` |
| `pnpm typecheck` | Type-check with `tsc` |
| `pnpm db:generate` | Generate a migration from schema changes |
| `pnpm db:migrate` | Apply migrations |
| `pnpm storage:backfill-image-meta` | Fill in missing image sizes and blurhashes once (`--dry-run` to count) |


## Installation

### Docker

Run these commands from the parent directory:

```sh
docker build -t ysocial-api ./api
docker build --target migrate -t ysocial-api-migrate ./api
docker network create ysocial
```

Prepare a runtime environment file from `env.sample`. Set `NODE_ENV=production`, an HTTPS `APP_ORIGIN`, and a persistent 64-character hex `SESSION_ENCRYPTION_KEY`. Set `DATABASE_URL` to a PostgreSQL address reachable from the container. Container localhost refers to the container itself.

Run migrations before starting the API, using the same environment for both:

```sh
docker run --rm --network ysocial --env-file ./api/.env ysocial-api-migrate
docker run -d --name api --network ysocial --env-file ./api/.env ysocial-api
```

The API runs as the unprivileged `node` user. The runtime image contains production dependencies only. The separate `migrate` target includes Drizzle Kit and migration files. Environment files stay outside both images, so supply secrets at runtime.

The web image reaches this container at `api:3100` on the `ysocial` network. Keep the API port private when Caddy handles public requests.

### Migrations

Drizzle only applies migrations whose journal timestamp is newer than the newest applied one. A migration merged later with an older timestamp would be skipped without any error, so the migrate step refuses to run and names the timestamps when it finds one. Give new migrations a timestamp above every existing entry in `drizzle/meta/_journal.json`.


## Optional features

### Translation

The Translate action needs a self-hosted [LibreTranslate](https://github.com/LibreTranslate/LibreTranslate) that only the API can reach. Without `TRANSLATE_URL` the feature stays off and the client hides the action.

```sh
docker run -d --name libretranslate --network ysocial --restart unless-stopped \
  -e LT_LOAD_ONLY=en,de,fr,es,it -e LT_UPDATE_MODELS=false \
  libretranslate/libretranslate
```

Then set `TRANSLATE_URL=http://libretranslate:5000`. Only the text of public posts is sent, without user identifiers. Results are cached in memory, each account is limited to 40 translations per 10 minutes, and at most 6 run at once. Direct messages are never translated, because the server cannot read them.

### Voice chats

Live voice chats need a self-hosted [LiveKit](https://livekit.io) SFU. Without `LIVEKIT_URL` the feature stays off. For local development, save this as `livekit.yaml` in the folder that holds the repositories:

```yaml
port: 7880
bind_addresses: ["127.0.0.1"]
rtc:
  node_ip: 127.0.0.1
keys:
  devkey: devsecret-change-me-devsecret-change-me
webhook:
  api_key: devkey
  urls:
    - http://127.0.0.1:3100/webhooks/livekit
```

```sh
docker run -d --name ysocial-livekit --network host \
  -v "$PWD/livekit.yaml:/livekit.yaml:ro" livekit/livekit-server --config /livekit.yaml
```

The voice chat values in `env.sample` match this file. In production, `LIVEKIT_URL` is the public `wss://` address browsers connect to. The API reaches LiveKit's HTTP API on the same host over `https://` unless `LIVEKIT_API_URL` says otherwise, and the SFU's webhook points at `/webhooks/livekit` on the API. LiveKit needs public UDP and TCP ports for media, so it runs on its own server rather than behind Cloudflare Tunnel. Every 10 seconds the API syncs participant counts, ends chats that have been empty for 30 seconds, ends chats whose post was hidden or whose host was banned, and removes banned accounts from rooms.

### Image placeholders

Post images carry their size and a blurhash. Migration `0086_post_image_metadata` only adds the columns, so images stored before it have none. Every pod runs a background worker that fills them in one image at a time (a few seconds apart, rechecking every six hours), reading the bytes from R2 or from the database row. `pnpm storage:backfill-image-meta` runs the same work once from a shell, and `--dry-run` only counts the images that are still missing.

### Songs

Posts can carry a song. Search, metadata, cover art and previews come from the public Deezer API, which needs no key. Browsers never contact Deezer: the API proxies covers (`/api/songs/covers/:hash`) and previews (`/api/songs/:id/preview`), so the CSP stays at `media-src 'self'`. A song is stored in Postgres when it is picked, so every pod and every later viewer reads the same row instead of calling Deezer again. Preview URLs expire after about 15 minutes and are refreshed on demand.

Outbound HTTPS must be allowed to `api.deezer.com`, `cdn-images.dzcdn.net`, `cdnt-preview.dzcdn.net` and, with a key, `api.odesli.co`. Deezer allows 50 requests per 5 seconds per IP, so each pod spends at most `DEEZER_REQUESTS_PER_WINDOW` (default 15) of them.

Links to other streaming services come from the Odesli (Songlink) `/matches` endpoint and need `SONGLINK_API_KEY`. Only songs that a post uses are looked up, one at a time, newest first, by a worker that every pod runs. The pods share one request budget (`SONGLINK_REQUESTS_PER_MINUTE`, default 2) through the `api_quotas` table, so adding pods never exceeds the key's limit. A song with the same ISRC as one that is already resolved reuses its links without a request. On a 429 the whole fleet pauses for the time in `Retry-After` (at least a minute, at most two hours) and the song is tried again afterwards; outages back off from five minutes to six hours. Until the links arrive the web client hides the services row. Without a key only Deezer is linked. Services that Odesli does not return for any of our songs (Qobuz, Spinrilla, Google Play) are not supported.


## Error codes

The API responds with a machine-readable error string, such as `invalid_content` with HTTP 400. Clients show it as a trace code like `YS-2004`. The full table is in the [error code reference](https://docs.ysocial.cc/reference/error-codes). The string-to-number mapping lives in the `shared` repository (`TraceCodes.kt`); when you add an error string here, add it there too.


## Contributing

Open an issue or a pull request. CI runs the test suite against PostgreSQL 18 on every push and pull request, so run `pnpm typecheck` and `pnpm test` before you push.


## Further reading

- [Architecture](https://docs.ysocial.cc/introduction/architecture)
- [Local development](https://docs.ysocial.cc/getting-started/local-development)
- [Environment variables](https://docs.ysocial.cc/reference/environment)
- [Database](https://docs.ysocial.cc/reference/database)
