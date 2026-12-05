import { randomUUID } from "node:crypto";
import { Router } from "express";
import { and, count, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { requireAdminWrite, requireStaff, requireStaffWrite } from "./admin-access.ts";
import { AuthError } from "./auth/provider.ts";
import { db } from "./db/index.ts";
import {
  eventAssets,
  eventResults,
  eventStages,
  eventSubmissionImages,
  eventSubmissions,
  events,
  moderationActivity,
  users,
} from "./db/schema.ts";
import {
  eventState,
  loadStages,
  submissionAuthors,
  submissionImages,
  voteCounts,
  type EventRow,
  type Transaction,
} from "./event-data.ts";
import { saveEventImage, sendEventImage } from "./event-images.ts";
import {
  defaultEventSettings,
  eventContentSchema,
  eventSettingsSchema,
  fieldsCompatible,
  fieldsSchema,
  slugSchema,
  stagesSchema,
} from "./event-schema.ts";
import { validateStageTimes } from "./event-stage.ts";
import { eventJson, stateJson } from "./events.ts";
import { hasBadgeKey } from "./profile-badges.ts";
import { postImageUploadBody, processPostImage } from "./post-images.ts";

const router = Router();
const pageSize = 25;
const maxProfileBadges = 10;

const idParam = z.uuid();

type Actor = { id: string; handle: string };

async function logActivity(
  tx: Transaction,
  actor: Actor,
  target: { id: string; handle: string },
  action: string,
  detail: string | null,
) {
  await tx.insert(moderationActivity).values({
    actorId: actor.id,
    actorHandle: actor.handle,
    targetId: target.id,
    targetHandle: target.handle,
    action,
    detail,
  });
}

async function findEvent(value: string) {
  const id = idParam.safeParse(value);
  if (!id.success) throw new AuthError(404, "event_not_found");
  const [event] = await db.select().from(events).where(eq(events.id, id.data));
  if (!event) throw new AuthError(404, "event_not_found");
  return event;
}

async function lockEvent(tx: Transaction, id: string) {
  const [event] = await tx.select().from(events).where(eq(events.id, id)).for("update");
  if (!event) throw new AuthError(404, "event_not_found");
  return event;
}

async function detail(event: EventRow, canEdit: boolean) {
  const state = await eventState(event);
  const [[submissionCount], [pendingCount]] = await Promise.all([
    db.select({ value: count() }).from(eventSubmissions).where(eq(eventSubmissions.eventId, event.id)),
    db.select({ value: count() }).from(eventSubmissions)
      .where(and(eq(eventSubmissions.eventId, event.id), eq(eventSubmissions.status, "pending"))),
  ]);
  return {
    now: new Date().toISOString(),
    canEdit,
    event: await eventJson(event),
    ...stateJson(state),
    submissionCount: submissionCount.value,
    pendingCount: pendingCount.value,
  };
}

router.get("/", async (req, res) => {
  const viewer = await requireStaff(req);
  const rows = await db.select().from(events).orderBy(desc(events.createdAt));
  const counts = await db.select({
    eventId: eventSubmissions.eventId,
    total: count(),
    pending: sql<number>`count(*) filter (where ${eventSubmissions.status} = 'pending')::int`,
  }).from(eventSubmissions).groupBy(eventSubmissions.eventId);
  const byEvent = new Map(counts.map((row) => [row.eventId, row]));
  const items = await Promise.all(rows.map(async (event) => {
    const state = await eventState(event);
    return {
      id: event.id,
      slug: event.slug,
      title: event.title,
      visibility: event.visibility,
      phase: state.phase,
      stageTitle: state.current?.title ?? null,
      submissionCount: byEvent.get(event.id)?.total ?? 0,
      pendingCount: byEvent.get(event.id)?.pending ?? 0,
      resultsPublished: Boolean(event.resultsPublishedAt),
    };
  }));
  res.json({ canEdit: viewer.role === "admin", events: items });
});

router.post("/", async (req, res) => {
  const viewer = await requireAdminWrite(req);
  const input = z.strictObject({ slug: slugSchema, title: eventContentSchema.title }).safeParse(req.body);
  if (!input.success) throw new AuthError(400, "invalid_event");
  const created = await db.transaction(async (tx) => {
    const [taken] = await tx.select({ id: events.id }).from(events).where(eq(events.slug, input.data.slug));
    if (taken) throw new AuthError(409, "event_slug_taken");
    const [row] = await tx.insert(events).values({
      slug: input.data.slug,
      title: input.data.title,
      settings: defaultEventSettings,
      createdBy: viewer.id,
    }).returning();
    await logActivity(tx, viewer, { id: row.id, handle: row.slug }, "createEvent", row.title);
    return row;
  });
  res.status(201).json(await detail(created, true));
});

router.get("/:id", async (req, res) => {
  const viewer = await requireStaff(req);
  res.json(await detail(await findEvent(req.params.id), viewer.role === "admin"));
});

const updateBody = z.strictObject({
  title: eventContentSchema.title,
  tagline: eventContentSchema.tagline,
  description: eventContentSchema.description,
  rules: eventContentSchema.rules,
  reward: eventContentSchema.reward,
  visibility: z.enum(["draft", "published", "archived"]),
  settings: eventSettingsSchema,
  fields: fieldsSchema,
  coverAssetId: z.uuid().nullable(),
  coverSquareAssetId: z.uuid().nullable(),
}).partial();

router.patch("/:id", async (req, res) => {
  const viewer = await requireAdminWrite(req);
  const input = updateBody.safeParse(req.body);
  if (!input.success || !Object.keys(input.data).length) throw new AuthError(400, "invalid_event");
  const found = await findEvent(req.params.id);
  const changes = input.data;
  const updated = await db.transaction(async (tx) => {
    const event = await lockEvent(tx, found.id);
    if (changes.fields) {
      const [used] = await tx.select({ value: count() }).from(eventSubmissions).where(eq(eventSubmissions.eventId, event.id));
      if (used.value > 0 && !fieldsCompatible(event.fields, changes.fields))
        throw new AuthError(409, "event_fields_locked");
    }
    const assetIds = [changes.coverAssetId, changes.coverSquareAssetId].filter((id): id is string => Boolean(id));
    if (assetIds.length) {
      const owned = await tx.select({ id: eventAssets.id }).from(eventAssets)
        .where(and(eq(eventAssets.eventId, event.id), inArray(eventAssets.id, assetIds)));
      if (owned.length !== new Set(assetIds).size) throw new AuthError(400, "invalid_event_asset");
    }
    if (changes.visibility === "published") {
      const [stage] = await tx.select({ value: count() }).from(eventStages).where(eq(eventStages.eventId, event.id));
      if (stage.value === 0) throw new AuthError(409, "event_needs_stages");
    }
    const [row] = await tx.update(events).set({ ...changes, updatedAt: new Date() })
      .where(eq(events.id, event.id)).returning();
    await logActivity(tx, viewer, { id: row.id, handle: row.slug }, "updateEvent", Object.keys(changes).join(", "));
    return row;
  });
  res.json(await detail(updated, true));
});

router.delete("/:id", async (req, res) => {
  const viewer = await requireAdminWrite(req);
  const found = await findEvent(req.params.id);
  await db.transaction(async (tx) => {
    const event = await lockEvent(tx, found.id);
    const [used] = await tx.select({ value: count() }).from(eventSubmissions).where(eq(eventSubmissions.eventId, event.id));
    if (event.visibility !== "draft" || used.value > 0) throw new AuthError(409, "event_not_deletable");
    await tx.delete(events).where(eq(events.id, event.id));
    await logActivity(tx, viewer, { id: event.id, handle: event.slug }, "deleteEvent", event.title);
  });
  res.sendStatus(204);
});

router.get("/:id/stages", async (req, res) => {
  await requireStaff(req);
  const event = await findEvent(req.params.id);
  res.json(stateJson(await eventState(event)));
});

router.put("/:id/stages", async (req, res) => {
  const viewer = await requireAdminWrite(req);
  const input = z.strictObject({ stages: stagesSchema }).safeParse(req.body);
  if (!input.success || !validateStageTimes(input.data.stages)) throw new AuthError(400, "invalid_event_stages");
  const found = await findEvent(req.params.id);
  const stages = input.data.stages;
  await db.transaction(async (tx) => {
    const event = await lockEvent(tx, found.id);
    const existing = (await loadStages(event.id)).map((stage) => stage.id);
    const kept = stages.flatMap((stage) => (stage.id ? [stage.id] : []));
    if (kept.some((id) => !existing.includes(id)) || new Set(kept).size !== kept.length)
      throw new AuthError(400, "invalid_event_stages");
    if (kept.length) await tx.delete(eventStages).where(and(eq(eventStages.eventId, event.id), notInArray(eventStages.id, kept)));
    else await tx.delete(eventStages).where(eq(eventStages.eventId, event.id));
    for (const stage of stages) {
      const values = { kind: stage.kind, title: stage.title, blurb: stage.blurb, startsAt: stage.startsAt, endsAt: stage.endsAt };
      if (stage.id) await tx.update(eventStages).set(values).where(eq(eventStages.id, stage.id));
      else await tx.insert(eventStages).values({ ...values, id: randomUUID(), eventId: event.id });
    }
    if (!stages.length && event.visibility === "published")
      await tx.update(events).set({ visibility: "draft" }).where(eq(events.id, event.id));
    await tx.update(events).set({ updatedAt: new Date() }).where(eq(events.id, event.id));
    await logActivity(tx, viewer, { id: event.id, handle: event.slug }, "setEventStages", `${stages.length} stages`);
  });
  res.json(await detail(await findEvent(found.id), true));
});

router.put("/:id/override", async (req, res) => {
  const viewer = await requireAdminWrite(req);
  const input = z.strictObject({ stageId: z.uuid().nullable() }).safeParse(req.body);
  if (!input.success) throw new AuthError(400, "invalid_event_stages");
  const found = await findEvent(req.params.id);
  await db.transaction(async (tx) => {
    const event = await lockEvent(tx, found.id);
    if (input.data.stageId) {
      const [stage] = await tx.select({ title: eventStages.title }).from(eventStages)
        .where(and(eq(eventStages.id, input.data.stageId), eq(eventStages.eventId, event.id)));
      if (!stage) throw new AuthError(400, "invalid_event_stages");
    }
    await tx.update(events).set({ stageOverrideId: input.data.stageId, updatedAt: new Date() }).where(eq(events.id, event.id));
    await logActivity(
      tx,
      viewer,
      { id: event.id, handle: event.slug },
      "setEventStageOverride",
      input.data.stageId ?? "cleared",
    );
  });
  res.json(await detail(await findEvent(found.id), true));
});

router.post("/:id/assets", async (req, res, next) => {
  const viewer = await requireAdminWrite(req);
  res.locals.uploaderId = viewer.id;
  res.locals.event = await findEvent(req.params.id);
  next();
}, postImageUploadBody, async (req, res) => {
  const uploaderId: string = res.locals.uploaderId;
  const event: EventRow = res.locals.event;
  const saved = await processPostImage(
    { body: req.body, uploaderId, filename: req.get("x-post-image-name"), ip: req.ip },
    (processed) => saveEventImage(processed, "event-assets/", async (tx, image) => {
      const [row] = await tx.insert(eventAssets).values({ eventId: event.id, ...image }).returning({ id: eventAssets.id });
      return { id: row.id, width: image.width, height: image.height, blurhash: image.blurhash };
    }),
  );
  res.status(201).json(saved);
});

router.get("/:id/assets/:assetId", async (req, res) => {
  await requireStaff(req);
  const event = await findEvent(req.params.id);
  const assetId = idParam.safeParse(req.params.assetId);
  if (!assetId.success) throw new AuthError(404, "event_image_not_found");
  const [asset] = await db.select({ objectKey: eventAssets.objectKey }).from(eventAssets)
    .where(and(eq(eventAssets.id, assetId.data), eq(eventAssets.eventId, event.id)));
  if (!asset) throw new AuthError(404, "event_image_not_found");
  res.set("Cache-Control", "private, no-store");
  await sendEventImage(res, asset.objectKey, "private, max-age=600");
});

const reviewStatuses = ["pending", "approved", "rejected", "withdrawn"] as const;

router.get("/:id/submissions", async (req, res) => {
  await requireStaff(req);
  const event = await findEvent(req.params.id);
  const status = z.enum(reviewStatuses).optional().catch(undefined).parse(req.query.status);
  const page = z.coerce.number().int().min(1).max(1000).catch(1).parse(req.query.page);
  const where = and(eq(eventSubmissions.eventId, event.id), status ? eq(eventSubmissions.status, status) : undefined);
  const [[total], rows] = await Promise.all([
    db.select({ value: count() }).from(eventSubmissions).where(where),
    db.select().from(eventSubmissions).where(where)
      .orderBy(desc(eventSubmissions.createdAt), desc(eventSubmissions.id))
      .limit(pageSize).offset((page - 1) * pageSize),
  ]);
  const [images, authors, counts] = await Promise.all([
    submissionImages(rows.map((row) => row.id)),
    submissionAuthors(rows.map((row) => row.userId)),
    voteCounts(event.id),
  ]);
  res.json({
    page,
    pageSize,
    total: total.value,
    submissions: rows.map((row) => ({
      id: row.id,
      status: row.status,
      data: row.data,
      reviewNote: row.reviewNote,
      feedback: row.feedback,
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      images: images.get(row.id) ?? [],
      author: authors.get(row.userId) ?? null,
      votes: counts.get(row.id) ?? 0,
    })),
  });
});

router.get("/:id/submissions/:submissionId/images/:imageId", async (req, res) => {
  await requireStaff(req);
  const event = await findEvent(req.params.id);
  const submissionId = idParam.safeParse(req.params.submissionId);
  const imageId = idParam.safeParse(req.params.imageId);
  if (!submissionId.success || !imageId.success) throw new AuthError(404, "event_image_not_found");
  const [image] = await db.select({ objectKey: eventSubmissionImages.objectKey }).from(eventSubmissionImages).where(and(
    eq(eventSubmissionImages.id, imageId.data),
    eq(eventSubmissionImages.submissionId, submissionId.data),
    eq(eventSubmissionImages.eventId, event.id),
  ));
  if (!image) throw new AuthError(404, "event_image_not_found");
  await sendEventImage(res, image.objectKey, "private, max-age=600");
});

const reviewBody = z.strictObject({
  status: z.enum(["pending", "approved", "rejected"]),
  reviewNote: z.string().max(2000).refine((value) => !value.includes("\u0000")).nullable().optional(),
  feedback: z.string().trim().max(1000).refine((value) => !value.includes("\u0000")).nullable().optional(),
});

router.patch("/:id/submissions/:submissionId", async (req, res) => {
  const viewer = await requireStaffWrite(req);
  const submissionId = idParam.safeParse(req.params.submissionId);
  const input = reviewBody.safeParse(req.body);
  if (!submissionId.success) throw new AuthError(404, "submission_not_found");
  if (!input.success) throw new AuthError(400, "invalid_review");
  if (input.data.status === "rejected" && !input.data.feedback) throw new AuthError(400, "feedback_required");
  const event = await findEvent(req.params.id);
  await db.transaction(async (tx) => {
    const [submission] = await tx.select({
      status: eventSubmissions.status,
      userId: eventSubmissions.userId,
      handle: users.handle,
    }).from(eventSubmissions).innerJoin(users, eq(users.id, eventSubmissions.userId))
      .where(and(eq(eventSubmissions.id, submissionId.data), eq(eventSubmissions.eventId, event.id)))
      .for("update", { of: eventSubmissions });
    if (!submission) throw new AuthError(404, "submission_not_found");
    if (submission.status === "withdrawn") throw new AuthError(409, "submission_withdrawn");
    await tx.update(eventSubmissions).set({
      status: input.data.status,
      reviewNote: input.data.reviewNote ?? null,
      feedback: input.data.status === "pending" ? null : (input.data.feedback ?? null),
      reviewedBy: viewer.id,
      reviewedAt: new Date(),
      updatedAt: new Date(),
    }).where(eq(eventSubmissions.id, submissionId.data));
    await logActivity(
      tx,
      viewer,
      { id: submission.userId, handle: submission.handle },
      "reviewEventSubmission",
      `${event.slug}: ${submission.status} to ${input.data.status}`,
    );
  });
  res.sendStatus(204);
});

async function ranking(event: EventRow) {
  const rows = await db.select().from(eventSubmissions)
    .where(and(eq(eventSubmissions.eventId, event.id), eq(eventSubmissions.status, "approved")));
  const [counts, images, authors, placed] = await Promise.all([
    voteCounts(event.id),
    submissionImages(rows.map((row) => row.id)),
    submissionAuthors(rows.map((row) => row.userId)),
    db.select().from(eventResults).where(eq(eventResults.eventId, event.id)),
  ]);
  const places = new Map(placed.map((row) => [row.submissionId, row]));
  return rows
    .map((row) => ({
      id: row.id,
      data: row.data,
      images: images.get(row.id) ?? [],
      author: authors.get(row.userId) ?? null,
      votes: counts.get(row.id) ?? 0,
      place: places.get(row.id)?.place ?? null,
      note: places.get(row.id)?.note ?? null,
      createdAt: row.createdAt,
    }))
    .sort((a, b) => b.votes - a.votes || a.createdAt.getTime() - b.createdAt.getTime())
    .map(({ createdAt: _createdAt, ...row }) => row);
}

router.get("/:id/winners", async (req, res) => {
  const viewer = await requireStaff(req);
  const event = await findEvent(req.params.id);
  res.json({
    canEdit: viewer.role === "admin",
    resultsPublishedAt: event.resultsPublishedAt?.toISOString() ?? null,
    submissions: await ranking(event),
  });
});

const winnersBody = z.strictObject({
  results: z.array(z.strictObject({
    submissionId: z.uuid(),
    place: z.number().int().min(1).max(100),
    note: z.string().trim().max(500).refine((value) => !value.includes("\u0000")).nullable().optional(),
  })).min(1).max(30),
  badgeMaxPlace: z.number().int().min(1).max(100).nullable().optional(),
  badgeReason: z.string().trim().max(80).refine((value) => !value.includes("\u0000")).nullable().optional(),
});

router.post("/:id/winners", async (req, res) => {
  const viewer = await requireAdminWrite(req);
  const input = winnersBody.safeParse(req.body);
  if (!input.success) throw new AuthError(400, "invalid_results");
  const ids = input.data.results.map((row) => row.submissionId);
  if (new Set(ids).size !== ids.length) throw new AuthError(400, "invalid_results");
  const found = await findEvent(req.params.id);
  let skippedBadges = 0;
  await db.transaction(async (tx) => {
    const event = await lockEvent(tx, found.id);
    const approved = await tx.select({ id: eventSubmissions.id, userId: eventSubmissions.userId }).from(eventSubmissions)
      .where(and(eq(eventSubmissions.eventId, event.id), eq(eventSubmissions.status, "approved"), inArray(eventSubmissions.id, ids)));
    if (approved.length !== ids.length) throw new AuthError(400, "invalid_results");
    await tx.delete(eventResults).where(eq(eventResults.eventId, event.id));
    await tx.insert(eventResults).values(input.data.results.map((row) => ({
      eventId: event.id,
      submissionId: row.submissionId,
      place: row.place,
      note: row.note || null,
    })));
    await tx.update(events).set({ resultsPublishedAt: event.resultsPublishedAt ?? new Date(), updatedAt: new Date() })
      .where(eq(events.id, event.id));

    const maxPlace = input.data.badgeMaxPlace ?? null;
    const badgeReason = input.data.badgeReason || null;
    if (maxPlace !== null) {
      const winnerIds = new Set(input.data.results
        .filter((row) => row.place <= maxPlace)
        .flatMap((row) => approved.filter((s) => s.id === row.submissionId).map((s) => s.userId)));
      for (const userId of winnerIds) {
        const [target] = await tx.select({ badges: users.badges }).from(users).where(eq(users.id, userId)).for("update");
        if (!target || hasBadgeKey(target.badges, "event-winner") || target.badges.length >= maxProfileBadges) {
          skippedBadges += 1;
          continue;
        }
        await tx.update(users).set({ badges: [...target.badges, { id: randomUUID(), key: "event-winner", ...(badgeReason ? { tooltip: badgeReason } : {}) }] })
          .where(eq(users.id, userId));
      }
    }
    await logActivity(
      tx,
      viewer,
      { id: event.id, handle: event.slug },
      "publishEventResults",
      `${input.data.results.length} places${maxPlace === null ? "" : `, badge up to place ${maxPlace}`}`,
    );
  });
  res.json({ skippedBadges, submissions: await ranking(await findEvent(found.id)) });
});

router.delete("/:id/winners", async (req, res) => {
  const viewer = await requireAdminWrite(req);
  const found = await findEvent(req.params.id);
  await db.transaction(async (tx) => {
    const event = await lockEvent(tx, found.id);
    await tx.delete(eventResults).where(eq(eventResults.eventId, event.id));
    await tx.update(events).set({ resultsPublishedAt: null, updatedAt: new Date() }).where(eq(events.id, event.id));
    await logActivity(tx, viewer, { id: event.id, handle: event.slug }, "unpublishEventResults", null);
  });
  res.sendStatus(204);
});

export default router;
