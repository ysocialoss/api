# Run the API with Docker

Run these commands from the parent directory:

```sh
docker build -t ysocial-api ./api
docker build --target migrate -t ysocial-api-migrate ./api
docker network create ysocial
```

Prepare a runtime environment file using `env.sample`. Set `NODE_ENV=production`,
an HTTPS `APP_ORIGIN`, and a persistent 64-character hex `SESSION_ENCRYPTION_KEY`.
Set `DATABASE_URL` to a PostgreSQL address reachable from the container.
Container localhost refers to the container itself.

Run migrations before starting the API, using the same environment for both:

```sh
docker run --rm --network ysocial --env-file ./api/.env ysocial-api-migrate
docker run -d --name api --network ysocial --env-file ./api/.env ysocial-api
```

Drizzle only applies migrations whose journal timestamp is newer than the newest applied one. A
migration merged later with an older timestamp would be skipped without any error, so the migrate
step refuses to run and names the timestamps when it finds one. Give new migrations a timestamp
above every existing entry in `drizzle/meta/_journal.json`.

The API listens on port 3100 and runs as the unprivileged `node` user. The runtime
image contains production dependencies only. The separate `migrate` target
includes Drizzle Kit and migration files. Environment files stay outside both
images. Supply secrets at runtime.

The web image can reach this container at `api:3100` on the `ysocial` network.
Keep the API port private when Caddy handles public requests.

# Translation

The Translate action is optional. It needs a self-hosted
[LibreTranslate](https://github.com/LibreTranslate/LibreTranslate) that only the API can
reach. Without `TRANSLATE_URL` the feature stays off and the client hides the action.

```sh
docker run -d --name libretranslate --network ysocial --restart unless-stopped \
  -e LT_LOAD_ONLY=en,de,fr,es,it -e LT_UPDATE_MODELS=false \
  libretranslate/libretranslate
```

Then set `TRANSLATE_URL=http://libretranslate:5000` in the API environment. Only the text
of public posts is sent, without user identifiers. Results are cached in memory, each
account is limited to 40 translations per 10 minutes, and at most 6 run at once. Direct
messages are never translated, because the server cannot read them.

# Voice chats

Live voice chats are optional. They need a self-hosted [LiveKit](https://livekit.io) SFU.
Without `LIVEKIT_URL` the feature stays off. For local development, save this as
`livekit.yaml` in the folder that holds the repositories:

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

The voice chat values in `env.sample` match this file. In production, `LIVEKIT_URL` is the
public `wss://` address browsers connect to. The API reaches LiveKit's HTTP API on the same
host over `https://` unless `LIVEKIT_API_URL` says otherwise, and the SFU's webhook points
at `/webhooks/livekit` on the API. LiveKit needs public UDP and TCP ports for media, so it
runs on its own server rather than behind Cloudflare Tunnel. Every 10 seconds the API
syncs participant counts, ends chats that have been empty for 30 seconds, ends chats whose
post was hidden or whose host was banned, and removes banned accounts from rooms.

# Image placeholders

Post images carry their size and a blurhash. Migration `0086_post_image_metadata` only adds the
columns, so images stored before it have none. Every pod runs a background worker that fills them in
one image at a time (a few seconds apart, rechecking every six hours), reading the bytes from R2 or
from the database row. `pnpm storage:backfill-image-meta` runs the same work once from a shell, and
`--dry-run` only counts the images that are still missing.

# Songs

Posts can carry a song. Search, metadata, cover art and previews come from the public Deezer
API, which needs no key. Browsers never contact Deezer: the API proxies covers
(`/api/songs/covers/:hash`) and previews (`/api/songs/:id/preview`), so the CSP stays at
`media-src 'self'`. A song is stored in Postgres when it is picked, so every pod and every later
viewer reads the same row instead of calling Deezer again. Preview URLs expire after about 15
minutes and are refreshed on demand.

Outbound HTTPS must be allowed to `api.deezer.com`, `cdn-images.dzcdn.net`,
`cdnt-preview.dzcdn.net` and, with a key, `api.odesli.co`. Deezer allows 50 requests per 5
seconds per IP, so each pod spends at most `DEEZER_REQUESTS_PER_WINDOW` (default 15) of them.

Links to other streaming services come from the Odesli (Songlink) `/matches` endpoint and need
`SONGLINK_API_KEY`. Only songs that a post uses are looked up, one at a time, newest first, by a
worker that every pod runs. The pods share one request budget (`SONGLINK_REQUESTS_PER_MINUTE`,
default 2) through the `api_quotas` table, so adding pods never exceeds the key's limit. A song
with the same ISRC as one that is already resolved reuses its links without a request. On a 429
the whole fleet pauses for the time in `Retry-After` (at least a minute, at most two hours) and
the song is tried again afterwards; outages back off from five minutes to six hours. Until the
links arrive the web client hides the services row, then shows it. Without a key only Deezer is
linked. Services that Odesli does not return for any of our songs (Qobuz, Spinrilla, Google Play)
are not supported.

# Error codes

The API responds with a machine-readable error string, such as `invalid_content`
with HTTP 400. The web client turns that string into a trace code shown to users
in parentheses, for example `Something went wrong ... (YS-2004)`.

The code-to-string mapping lives in `ysocial_web/src/lib/api.ts` (`traceCodes`).
When you add an API error string, add it there too, in the matching range.

| Code | Error string | Meaning |
| --- | --- | --- |
| YS-0001 | (none) | The server could not be reached (network failure, offline, or status 0). |
| YS-0002 | (none) | The response did not match the expected schema. |
| YS-0003 | (none) | Any other client-side failure that is not an API error. |

## 1xxx: Auth

| Code | Error string | Meaning |
| --- | --- | --- |
| YS-1001 | `invalid_origin` | The request came from an origin the API does not accept. |
| YS-1002 | `sign_in_required` | No valid session was sent with the request. |
| YS-1003 | `onboarding_required` | The account has no handle yet and must choose one. |
| YS-1004 | `account_deleted` | The account has been deleted. |
| YS-1005 | `already_onboarded` | Onboarding was attempted for an account that is already set up. |
| YS-1006 | `invalid_login_state` | The sign-in state check failed, for example an expired or tampered login attempt. |
| YS-1007 | `invalid_provider_identity` | The identity returned by the sign-in provider was not valid. |
| YS-1008 | `login_not_configured` | The sign-in provider is not configured on the server. |
| YS-1009 | `provider_unavailable` | The sign-in provider could not be reached. |
| YS-1010 | `invalid_app_login` | A native app sign-in used a redirect URI that is not registered or a malformed code challenge. |
| YS-1011 | `invalid_login_code` | The one-time app sign-in code was wrong, expired, already used, or did not match its code verifier. |

## 2xxx: Posts

| Code | Error string | Meaning |
| --- | --- | --- |
| YS-2001 | `post_not_found` | The post does not exist or is no longer available. |
| YS-2002 | `not_post_author` | The caller tried to change a post they did not write. |
| YS-2003 | `edit_window_expired` | The post is past its edit window. |
| YS-2004 | `invalid_content` | The post body failed validation (see `src/posts.ts`). |
| YS-2005 | `invalid_post_id` | The post ID is malformed. |
| YS-2006 | `post_id_conflict` | A retried post reused an ID with different content. |
| YS-2007 | `invalid_topic` | The topic is not valid. |
| YS-2008 | `poll_not_found` | The poll does not exist. |
| YS-2009 | `invalid_poll_option` | The chosen poll option does not belong to this poll. |
| YS-2011 | `poll_is_anonymous` | The request needed poll voter identity, but the poll is anonymous. |
| YS-2012 | `invalid_repost` | The repost target is not valid. |

## 3xxx: Profiles

| Code | Error string | Meaning |
| --- | --- | --- |
| YS-3001 | `profile_not_found` | The profile does not exist. |
| YS-3002 | `invalid_profile` | The profile details failed validation. |
| YS-3003 | `invalid_handle` | The handle is malformed or unavailable. |
| YS-3004 | `cannot_follow_self` | The caller tried to follow their own profile. |
| YS-3008 | `invalid_advent_door` | The advent calendar year or door number is malformed. |
| YS-3009 | `advent_door_closed` | The advent calendar door is not open today, either still locked or already past. |
| YS-3010 | `advent_reward_not_found` | The advent calendar reward has not been received yet, so it cannot be switched on. |

## 4xxx: Paging, inbox and push

| Code | Error string | Meaning |
| --- | --- | --- |
| YS-4001 | `invalid_cursor` | The pagination cursor is malformed or stale. |
| YS-4002 | `invalid_activity_query` | The activity query parameters are not valid. |
| YS-4003 | `invalid_notification_id` | The notification ID is malformed. |
| YS-4004 | `invalid_notification_query` | The notification query parameters are not valid. |
| YS-4005 | `invalid_push_mute` | The push mute request is not valid. |
| YS-4006 | `push_not_configured` | Push notifications are not configured on the server. |
| YS-4007 | `invalid_push_subscription` | The push subscription is malformed. |
| YS-4008 | `notification_not_found` | The notification does not exist. |
| YS-4009 | `push_subscription_not_found` | The push subscription does not exist. |
| YS-4010 | `invalid_feed_events` | A batch of feed activity events failed validation. |
| YS-4011 | `invalid_feed_preferences` | The feed preferences update is not valid. |

## 5xxx: Media

| Code | Error string | Meaning |
| --- | --- | --- |
| YS-5001 | `invalid_avatar` | The avatar image could not be read or is not allowed. |
| YS-5002 | `avatar_png_required` | The avatar must be sent as PNG. |
| YS-5003 | `avatar_not_found` | The avatar does not exist. |
| YS-5004 | `avatar_storage_not_configured` | Avatar storage is not configured on the server. |
| YS-5005 | `avatar_storage_unavailable` | Avatar storage could not be reached. |
| YS-5006 | `invalid_banner` | The banner image could not be read or is not allowed. |
| YS-5007 | `invalid_banner_crop` | The banner crop values are not valid. |
| YS-5008 | `banner_not_found` | The banner does not exist. |
| YS-5009 | `avatar_in_use` | The avatar is still referenced and cannot be removed. |
| YS-5010 | `invalid_voice` | The voice recording could not be read. |
| YS-5011 | `voice_too_short` | The voice recording is shorter than 2 seconds. |
| YS-5012 | `voice_too_long` | The voice recording is longer than 10 minutes. |
| YS-5013 | `invalid_voice_selection` | The voice recording expired or was already used. |
| YS-5014 | `voice_audio_required` | The request did not include audio. |
| YS-5015 | `voice_not_found` | The voice message does not exist. |
| YS-5016 | `voice_processing_unavailable` | Voice processing is unavailable. |
| YS-5017 | `voice_processing_busy` | Voice processing is at capacity. The client retries this automatically. |
| YS-5018 | `voice_not_configured` | Voice processing is not configured on the server. |
| YS-5032 | `invalid_audio` | The uploaded audio file could not be read. |
| YS-5033 | `audio_too_short` | The uploaded audio file is shorter than 2 seconds. |
| YS-5034 | `audio_too_long` | The uploaded audio file is longer than 10 minutes. |
| YS-5035 | `audio_format_required` | The upload is not an MP3, WAV, FLAC or M4A file. |

## 6xxx: GIFs

| Code | Error string | Meaning |
| --- | --- | --- |
| YS-6001 | `invalid_gif_selection` | The GIF selection expired or is not valid. |
| YS-6002 | `invalid_search` | The search query is not valid. |
| YS-6003 | `gif_search_limit` | The GIF search rate limit was reached. |
| YS-6004 | `gif_search_unavailable` | The GIF provider could not be reached. |
| YS-6005 | `klipy_not_configured` | The GIF provider is not configured on the server. |

## 7xxx: API plumbing

| Code | Error string | Meaning |
| --- | --- | --- |
| YS-7001 | `route_not_found` | No route matches the request (HTTP 404). |
| YS-7002 | `unexpected_response` | The API response did not match what the client expected. |

## 8xxx: Events

| Code | Error string | Meaning |
| --- | --- | --- |
| YS-8001 | `event_not_found` | The event does not exist or is not public. |
| YS-8002 | `event_closed` | The event is archived and no longer accepts changes. |
| YS-8003 | `event_slug_taken` | An event already uses this address. |
| YS-8004 | `invalid_event` | The event details failed validation. |
| YS-8005 | `invalid_event_stages` | The stage schedule is not valid, for example overlapping or ending before it starts. |
| YS-8006 | `event_needs_stages` | An event needs at least one stage before it can be published. |
| YS-8007 | `event_fields_locked` | Entries already exist, so existing form fields cannot be removed or changed to another type. |
| YS-8008 | `invalid_event_asset` | The cover image does not belong to this event. |
| YS-8009 | `event_not_deletable` | Only draft events without entries can be deleted. |
| YS-8010 | `gallery_not_open` | The entries are not public at this stage of the event. |
| YS-8011 | `submissions_closed` | The event is not accepting entries right now. |
| YS-8012 | `voting_closed` | The event is not open for voting right now. |
| YS-8013 | `submission_limit_reached` | The per-person entry limit for this event was reached. |
| YS-8014 | `submission_not_found` | The entry does not exist or does not belong to the caller. |
| YS-8015 | `submission_withdrawn` | The entry was withdrawn and cannot be changed. |
| YS-8016 | `submission_locked` | The entry can no longer be withdrawn because voting has started. |
| YS-8017 | `invalid_event_submission` | The entry does not match the event's form. |
| YS-8018 | `invalid_event_image` | An image in the entry was not uploaded by the caller for this event. |
| YS-8019 | `event_image_not_found` | The event image does not exist or is not visible to the caller. |
| YS-8020 | `event_image_limit` | Too many uploaded images are waiting to be used in an entry. |
| YS-8021 | `vote_limit_reached` | The caller has used all their votes in this event. |
| YS-8022 | `own_submission` | Entries cannot be voted for by their author. |
| YS-8023 | `account_too_new` | The account is too new to take part in this event. |
| YS-8024 | `results_not_published` | The results have not been published yet. |
| YS-8025 | `invalid_review` | The review decision is not valid. |
| YS-8026 | `feedback_required` | Rejecting an entry needs a reason that is shown to its author. |
| YS-8027 | `invalid_results` | The list of winners is not valid. |

## 94xx: Voice chats

| Code | Error string | Meaning |
| --- | --- | --- |
| YS-9401 | `voice_chats_unavailable` | Voice chats are not configured on the server or the media server cannot be reached. |
| YS-9402 | `voice_chat_not_found` | The voice chat does not exist or the caller may not see it. |
| YS-9403 | `voice_chat_ended` | The voice chat has ended. |
| YS-9404 | `voice_chat_full` | The voice chat has reached `VOICE_CHAT_MAX_PARTICIPANTS`. |
| YS-9405 | `voice_chat_removed` | The host or a vote removed the caller from this voice chat. |
| YS-9406 | `voice_chat_already_live` | The caller already hosts a voice chat that people are in. |
| YS-9407 | `invalid_voice_chat_invitees` | An invite-only voice chat needs at least one person who may be invited. |
| YS-9408 | `invalid_voice_chat_state` | The mute, deafen or vote request body is not valid. |
| YS-9409 | `not_in_voice_chat` | The caller must be in the voice chat to do this. |
| YS-9410 | `not_voice_chat_host` | Only the host can do this. |
| YS-9411 | `voice_chat_participant_not_found` | The person is not in the voice chat. |
| YS-9412 | `vote_kick_unavailable` | Too few people are in the voice chat to vote someone out. |
| YS-9413 | `invalid_user_id` | The user ID is malformed or refers to the caller. |

## 9xxx: Unlisted errors

An error string that is not in `traceCodes` gets a code from 9000 to 9999. The
number is a hash of the HTTP status and error string, so the same error always
gets the same code. The number itself carries no meaning. To find the cause,
search the codebase for the error string shown in the request or logs.
