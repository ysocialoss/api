import { Router } from "express";
import { and, asc, count, desc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { AuthError } from "./auth/provider.ts";
import { readViewerId, requireUser } from "./auth/request.ts";
import { db } from "./db/index.ts";
import {
  eventAssets,
  eventResults,
  eventStages,
  eventSubmissionImages,
  eventSubmissions,
  eventVotes,
  events,
} from "./db/schema.ts";
import {
  assetMeta,
  countSubmissions,
  eventState,
  expirePendingImages,
  lockUserEvent,
  requireAccountAge,
  stageJson,
  submissionAuthors,
  submissionImages,
  voteCounts,
  type EventRow,
  type EventState,
} from "./event-data.ts";
import { saveEventImage, sendEventImage } from "./event-images.ts";
import { imageIdsOf, slugSchema, submissionSchema } from "./event-schema.ts";
import { computeStage, eventPhase, stageRules } from "./event-stage.ts";
import { postImageUploadBody, processPostImage } from "./post-images.ts";

const router = Router();
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

const pageSize = 24;
const pendingImageLimit = 12;
const pendingImageLifetimeMs = 60 * 60 * 1000;

function slugOf(value: string) {
  const slug = slugSchema.safeParse(value);
  if (!slug.success) throw new AuthError(404, "event_not_found");
  return slug.data;
}

async function publicEvent(value: string) {
  const slug = slugOf(value);
  const [event] = await db.select().from(events)
    .where(and(eq(events.slug, slug), inArray(events.visibility, ["published", "archived"])));
  if (!event) throw new AuthError(404, "event_not_found");
  return event;
}

async function openEvent(value: string) {
  const event = await publicEvent(value);
  if (event.visibility !== "published") throw new AuthError(409, "event_closed");
  return event;
}

export function galleryOpen(event: EventRow, state: EventState) {
  if (event.resultsPublishedAt) return true;
  if (state.current) return stageRules[state.current.kind].gallery;
  return state.phase === "ended";
}

function requireStage(state: EventState, action: "submit" | "vote", code: string) {
  if (!state.current || !stageRules[state.current.kind][action]) throw new AuthError(409, code);
}

export async function eventJson(event: EventRow) {
  const assets = await assetMeta([event.coverAssetId, event.coverSquareAssetId]);
  return {
    id: event.id,
    slug: event.slug,
    title: event.title,
    tagline: event.tagline,
    description: event.description,
    rules: event.rules,
    reward: event.reward,
    visibility: event.visibility,
    settings: event.settings,
    fields: event.fields,
    cover: (event.coverAssetId && assets.get(event.coverAssetId)) || null,
    coverSquare: (event.coverSquareAssetId && assets.get(event.coverSquareAssetId)) || null,
    resultsPublished: Boolean(event.resultsPublishedAt),
  };
}

export function stateJson(state: EventState) {
  return {
    stages: state.stages.map(stageJson),
    currentStageId: state.current?.id ?? null,
    nextStageId: state.next?.id ?? null,
    overridden: state.overridden,
    phase: state.phase,
  };
}

async function ownSubmissions(eventId: string, userId: string) {
  const rows = await db.select().from(eventSubmissions)
    .where(and(eq(eventSubmissions.eventId, eventId), eq(eventSubmissions.userId, userId)))
    .orderBy(asc(eventSubmissions.createdAt));
  const images = await submissionImages(rows.map((row) => row.id));
  return rows.map((row) => ({
    id: row.id,
    status: row.status,
    data: row.data,
    feedback: row.feedback,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    images: images.get(row.id) ?? [],
  }));
}

router.get("/", async (_req, res) => {
  const now = new Date();
  const rows = await db.select().from(events)
    .where(inArray(events.visibility, ["published", "archived"])).orderBy(desc(events.createdAt));
  const stages = rows.length
    ? await db.select().from(eventStages).where(inArray(eventStages.eventId, rows.map((row) => row.id)))
    : [];
  const assets = await assetMeta(rows.flatMap((row) => [row.coverAssetId, row.coverSquareAssetId]));
  res.json({
    now: now.toISOString(),
    events: rows.map((event) => {
      const own = stages.filter((stage) => stage.eventId === event.id);
      const state = computeStage(own, event.stageOverrideId, now);
      const phase = eventPhase(
        state,
        { resultsPublished: Boolean(event.resultsPublishedAt), archived: event.visibility === "archived" },
        now,
      );
      return {
        slug: event.slug,
        title: event.title,
        tagline: event.tagline,
        cover: (event.coverAssetId && assets.get(event.coverAssetId)) || null,
        coverSquare: (event.coverSquareAssetId && assets.get(event.coverSquareAssetId)) || null,
        phase,
        stage: state.current ? { kind: state.current.kind, title: state.current.title, endsAt: state.overridden ? null : state.current.endsAt.toISOString() } : null,
        startsAt: state.stages[0]?.startsAt.toISOString() ?? null,
        endsAt: state.stages.at(-1)?.endsAt.toISOString() ?? null,
      };
    }),
  });
});

router.get("/:slug", async (req, res) => {
  const event = await publicEvent(req.params.slug);
  const viewerId = await readViewerId(req);
  const state = await eventState(event);
  const submissions = viewerId ? await ownSubmissions(event.id, viewerId) : [];
  let votesUsed = 0;
  if (viewerId) {
    const [row] = await db.select({ value: count() }).from(eventVotes)
      .where(and(eq(eventVotes.eventId, event.id), eq(eventVotes.userId, viewerId)));
    votesUsed = row.value;
  }
  const limit = event.settings.votesPerUser;
  res.json({
    now: new Date().toISOString(),
    event: await eventJson(event),
    ...stateJson(state),
    galleryOpen: galleryOpen(event, state),
    viewer: viewerId
      ? {
        signedIn: true,
        submissions,
        votesUsed,
        votesRemaining: limit === null ? null : Math.max(0, limit - votesUsed),
      }
      : { signedIn: false, submissions: [], votesUsed: 0, votesRemaining: limit },
  });
});

async function galleryItems(event: EventRow, rows: (typeof eventSubmissions.$inferSelect)[], viewerId: string | null) {
  const [images, authors, counts, voted] = await Promise.all([
    submissionImages(rows.map((row) => row.id)),
    submissionAuthors(rows.map((row) => row.userId)),
    voteCounts(event.id),
    viewerId
      ? db.select({ submissionId: eventVotes.submissionId }).from(eventVotes)
        .where(and(eq(eventVotes.eventId, event.id), eq(eventVotes.userId, viewerId)))
      : Promise.resolve([]),
  ]);
  const votedIds = new Set(voted.map((row) => row.submissionId));
  const anonymous = event.settings.anonymize && !event.resultsPublishedAt;
  const showCounts = event.settings.showLiveCounts || Boolean(event.resultsPublishedAt);
  return rows.map((row) => ({
    id: row.id,
    data: row.data,
    images: images.get(row.id) ?? [],
    author: anonymous ? null : (authors.get(row.userId) ?? null),
    votes: showCounts ? (counts.get(row.id) ?? 0) : null,
    voted: votedIds.has(row.id),
    own: row.userId === viewerId,
  }));
}

router.get("/:slug/submissions", async (req, res) => {
  const event = await publicEvent(req.params.slug);
  const state = await eventState(event);
  if (!galleryOpen(event, state)) throw new AuthError(403, "gallery_not_open");
  const page = z.coerce.number().int().min(1).max(1000).catch(1).parse(req.query.page);
  const viewerId = await readViewerId(req);
  const where = and(eq(eventSubmissions.eventId, event.id), eq(eventSubmissions.status, "approved"));
  const [[total], rows] = await Promise.all([
    db.select({ value: count() }).from(eventSubmissions).where(where),
    db.select().from(eventSubmissions).where(where)
      .orderBy(asc(eventSubmissions.createdAt), asc(eventSubmissions.id))
      .limit(pageSize).offset((page - 1) * pageSize),
  ]);
  res.json({ page, pageSize, total: total.value, submissions: await galleryItems(event, rows, viewerId) });
});

router.get("/:slug/results", async (req, res) => {
  const event = await publicEvent(req.params.slug);
  if (!event.resultsPublishedAt) throw new AuthError(404, "results_not_published");
  const viewerId = await readViewerId(req);
  const placed = await db.select({ submission: eventSubmissions, place: eventResults.place, note: eventResults.note })
    .from(eventResults).innerJoin(eventSubmissions, eq(eventSubmissions.id, eventResults.submissionId))
    .where(eq(eventResults.eventId, event.id)).orderBy(asc(eventResults.place), asc(eventSubmissions.createdAt));
  const items = await galleryItems(event, placed.map((row) => row.submission), viewerId);
  res.json({
    publishedAt: event.resultsPublishedAt.toISOString(),
    results: placed.map((row, index) => ({ place: row.place, note: row.note, ...items[index] })),
  });
});

router.get("/:slug/assets/:id", async (req, res) => {
  const event = await publicEvent(req.params.slug);
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) throw new AuthError(404, "event_image_not_found");
  const [asset] = await db.select({ objectKey: eventAssets.objectKey }).from(eventAssets)
    .where(and(eq(eventAssets.id, id.data), eq(eventAssets.eventId, event.id)));
  if (!asset) throw new AuthError(404, "event_image_not_found");
  await sendEventImage(res, asset.objectKey, "public, max-age=3600");
});

router.get("/:slug/images/:id", async (req, res) => {
  const event = await publicEvent(req.params.slug);
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) throw new AuthError(404, "event_image_not_found");
  const viewerId = await readViewerId(req);
  const [image] = await db.select({
    objectKey: eventSubmissionImages.objectKey,
    uploaderId: eventSubmissionImages.uploaderId,
    status: eventSubmissions.status,
  }).from(eventSubmissionImages)
    .leftJoin(eventSubmissions, eq(eventSubmissions.id, eventSubmissionImages.submissionId))
    .where(and(eq(eventSubmissionImages.id, id.data), eq(eventSubmissionImages.eventId, event.id)));
  if (!image) throw new AuthError(404, "event_image_not_found");
  if (viewerId && image.uploaderId === viewerId) return sendEventImage(res, image.objectKey, "private, no-store");
  const state = await eventState(event);
  if (image.status !== "approved" || !galleryOpen(event, state)) throw new AuthError(404, "event_image_not_found");
  await sendEventImage(res, image.objectKey, "private, max-age=600");
});

router.post("/:slug/submission-images", async (req, res, next) => {
  const user = await requireUser(req);
  const event = await openEvent(req.params.slug);
  requireStage(await eventState(event), "submit", "submissions_closed");
  await requireAccountAge(db, user.id, event.settings.minAccountAgeDays);
  res.locals.uploaderId = user.id;
  res.locals.eventId = event.id;
  next();
}, postImageUploadBody, async (req, res) => {
  const uploaderId: string = res.locals.uploaderId;
  const eventId: string = res.locals.eventId;
  const saved = await processPostImage(
    { body: req.body, uploaderId, filename: req.get("x-post-image-name"), ip: req.ip },
    (processed) => saveEventImage(processed, "event-images/", async (tx, image) => {
      await lockUserEvent(tx, eventId, uploaderId);
      await expirePendingImages(tx, uploaderId);
      const [pending] = await tx.select({ value: count() }).from(eventSubmissionImages).where(and(
        eq(eventSubmissionImages.uploaderId, uploaderId),
        eq(eventSubmissionImages.eventId, eventId),
        isNull(eventSubmissionImages.submissionId),
      ));
      if (pending.value >= pendingImageLimit) throw new AuthError(429, "event_image_limit");
      const [row] = await tx.insert(eventSubmissionImages).values({
        eventId,
        uploaderId,
        ...image,
        expiresAt: new Date(Date.now() + pendingImageLifetimeMs),
      }).returning({ id: eventSubmissionImages.id });
      return { id: row.id, width: image.width, height: image.height, blurhash: image.blurhash };
    }),
  );
  res.status(201).json(saved);
});

router.delete("/:slug/submission-images/:id", async (req, res) => {
  const user = await requireUser(req);
  const event = await publicEvent(req.params.slug);
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) throw new AuthError(404, "event_image_not_found");
  await db.delete(eventSubmissionImages).where(and(
    eq(eventSubmissionImages.id, id.data),
    eq(eventSubmissionImages.eventId, event.id),
    eq(eventSubmissionImages.uploaderId, user.id),
    isNull(eventSubmissionImages.submissionId),
  ));
  res.sendStatus(204);
});

const submissionBody = z.strictObject({ data: z.record(z.string(), z.unknown()) });

async function writeSubmission(req: Parameters<typeof requireUser>[0], slug: string, submissionId: string | null) {
  const user = await requireUser(req);
  const event = await openEvent(slug);
  requireStage(await eventState(event), "submit", "submissions_closed");
  await requireAccountAge(db, user.id, event.settings.minAccountAgeDays);
  const body = submissionBody.safeParse(req.body);
  if (!body.success) throw new AuthError(400, "invalid_event_submission");
  const parsed = submissionSchema(event.fields).safeParse(body.data.data);
  if (!parsed.success) throw new AuthError(400, "invalid_event_submission");
  const data = parsed.data;
  const imageIds = [...new Set(imageIdsOf(event.fields, data))];
  const status = event.settings.requireReview ? "pending" : "approved";

  const id = await db.transaction(async (tx) => {
    await lockUserEvent(tx, event.id, user.id);
    let target = submissionId;
    if (target) {
      const [own] = await tx.select({ status: eventSubmissions.status }).from(eventSubmissions)
        .where(and(eq(eventSubmissions.id, target), eq(eventSubmissions.eventId, event.id), eq(eventSubmissions.userId, user.id)))
        .for("update");
      if (!own) throw new AuthError(404, "submission_not_found");
      if (own.status === "withdrawn") throw new AuthError(409, "submission_withdrawn");
    } else if (await countSubmissions(tx, event.id, user.id) >= event.settings.maxSubmissionsPerUser) {
      throw new AuthError(409, "submission_limit_reached");
    }

    if (imageIds.length) {
      const usable = await tx.select({ id: eventSubmissionImages.id }).from(eventSubmissionImages).where(and(
        inArray(eventSubmissionImages.id, imageIds),
        eq(eventSubmissionImages.eventId, event.id),
        eq(eventSubmissionImages.uploaderId, user.id),
        target
          ? sql`(${eventSubmissionImages.submissionId} is null or ${eventSubmissionImages.submissionId} = ${target})`
          : isNull(eventSubmissionImages.submissionId),
      ));
      if (usable.length !== imageIds.length) throw new AuthError(400, "invalid_event_image");
    }

    if (target) {
      await tx.update(eventSubmissions).set({
        data,
        status,
        feedback: null,
        reviewedBy: null,
        reviewedAt: null,
        updatedAt: new Date(),
      }).where(eq(eventSubmissions.id, target));
    } else {
      const [row] = await tx.insert(eventSubmissions)
        .values({ eventId: event.id, userId: user.id, data, status })
        .returning({ id: eventSubmissions.id });
      target = row.id;
    }

    if (imageIds.length)
      await tx.update(eventSubmissionImages).set({ submissionId: target })
        .where(inArray(eventSubmissionImages.id, imageIds));
    await tx.delete(eventSubmissionImages).where(and(
      eq(eventSubmissionImages.submissionId, target),
      imageIds.length ? notInArray(eventSubmissionImages.id, imageIds) : undefined,
    ));
    return target;
  });

  const [own] = (await ownSubmissions(event.id, user.id)).filter((row) => row.id === id);
  return own;
}

router.post("/:slug/my-submissions", async (req, res) => {
  res.status(201).json(await writeSubmission(req, req.params.slug, null));
});

router.put("/:slug/my-submissions/:id", async (req, res) => {
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) throw new AuthError(404, "submission_not_found");
  res.json(await writeSubmission(req, req.params.slug, id.data));
});

router.delete("/:slug/my-submissions/:id", async (req, res) => {
  const user = await requireUser(req);
  const event = await openEvent(req.params.slug);
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) throw new AuthError(404, "submission_not_found");
  if (galleryOpen(event, await eventState(event))) throw new AuthError(409, "submission_locked");
  const [row] = await db.update(eventSubmissions).set({ status: "withdrawn", updatedAt: new Date() })
    .where(and(
      eq(eventSubmissions.id, id.data),
      eq(eventSubmissions.eventId, event.id),
      eq(eventSubmissions.userId, user.id),
      sql`${eventSubmissions.status} <> 'withdrawn'`,
    )).returning({ id: eventSubmissions.id });
  if (!row) throw new AuthError(404, "submission_not_found");
  res.sendStatus(204);
});

async function voteSummary(eventId: string, userId: string, limit: number | null) {
  const [row] = await db.select({ value: count() }).from(eventVotes)
    .where(and(eq(eventVotes.eventId, eventId), eq(eventVotes.userId, userId)));
  return { votesUsed: row.value, votesRemaining: limit === null ? null : Math.max(0, limit - row.value) };
}

router.put("/:slug/votes/:submissionId", async (req, res) => {
  const user = await requireUser(req);
  const event = await openEvent(req.params.slug);
  requireStage(await eventState(event), "vote", "voting_closed");
  await requireAccountAge(db, user.id, event.settings.minAccountAgeDays);
  const submissionId = z.uuid().safeParse(req.params.submissionId);
  if (!submissionId.success) throw new AuthError(404, "submission_not_found");
  await db.transaction(async (tx) => {
    await lockUserEvent(tx, event.id, user.id);
    const [submission] = await tx.select({ userId: eventSubmissions.userId }).from(eventSubmissions).where(and(
      eq(eventSubmissions.id, submissionId.data),
      eq(eventSubmissions.eventId, event.id),
      eq(eventSubmissions.status, "approved"),
    ));
    if (!submission) throw new AuthError(404, "submission_not_found");
    if (submission.userId === user.id) throw new AuthError(403, "own_submission");
    const [existing] = await tx.select({ id: eventVotes.submissionId }).from(eventVotes)
      .where(and(eq(eventVotes.submissionId, submissionId.data), eq(eventVotes.userId, user.id)));
    if (existing) return;
    const limit = event.settings.votesPerUser;
    if (limit !== null) {
      const [used] = await tx.select({ value: count() }).from(eventVotes)
        .where(and(eq(eventVotes.eventId, event.id), eq(eventVotes.userId, user.id)));
      if (used.value >= limit) throw new AuthError(409, "vote_limit_reached");
    }
    await tx.insert(eventVotes).values({ submissionId: submissionId.data, userId: user.id, eventId: event.id });
  });
  res.json(await voteSummary(event.id, user.id, event.settings.votesPerUser));
});

router.delete("/:slug/votes/:submissionId", async (req, res) => {
  const user = await requireUser(req);
  const event = await openEvent(req.params.slug);
  requireStage(await eventState(event), "vote", "voting_closed");
  const submissionId = z.uuid().safeParse(req.params.submissionId);
  if (!submissionId.success) throw new AuthError(404, "submission_not_found");
  await db.delete(eventVotes).where(and(
    eq(eventVotes.submissionId, submissionId.data),
    eq(eventVotes.userId, user.id),
    eq(eventVotes.eventId, event.id),
  ));
  res.json(await voteSummary(event.id, user.id, event.settings.votesPerUser));
});

export default router;
