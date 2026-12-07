import { and, asc, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { AuthError } from "./auth/provider.ts";
import { db } from "./db/index.ts";
import {
  eventAssets,
  eventStages,
  eventSubmissionImages,
  eventSubmissions,
  eventVotes,
  events,
  users,
} from "./db/schema.ts";
import { computeStage, eventPhase, type StageLike } from "./event-stage.ts";
import { userSelection } from "./user-data.ts";

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type EventRow = typeof events.$inferSelect;

export async function loadStages(eventId: string): Promise<StageLike[]> {
  return db.select({
    id: eventStages.id,
    kind: eventStages.kind,
    title: eventStages.title,
    blurb: eventStages.blurb,
    startsAt: eventStages.startsAt,
    endsAt: eventStages.endsAt,
  }).from(eventStages).where(eq(eventStages.eventId, eventId)).orderBy(asc(eventStages.startsAt));
}

export async function eventState(event: EventRow, now = new Date()) {
  const state = computeStage(await loadStages(event.id), event.stageOverrideId, now);
  const phase = eventPhase(
    state,
    { resultsPublished: Boolean(event.resultsPublishedAt), archived: event.visibility === "archived" },
    now,
  );
  return { ...state, phase };
}

export type EventState = Awaited<ReturnType<typeof eventState>>;

export const stageJson = (stage: StageLike) => ({
  id: stage.id,
  kind: stage.kind,
  title: stage.title,
  blurb: stage.blurb,
  startsAt: stage.startsAt.toISOString(),
  endsAt: stage.endsAt.toISOString(),
});

export type ImageMeta = { id: string; width: number; height: number; blurhash: string | null };

export async function assetMeta(ids: (string | null)[]) {
  const wanted = ids.filter((id): id is string => Boolean(id));
  const rows: ImageMeta[] = wanted.length
    ? await db.select({ id: eventAssets.id, width: eventAssets.width, height: eventAssets.height, blurhash: eventAssets.blurhash })
      .from(eventAssets).where(inArray(eventAssets.id, wanted))
    : [];
  return new Map(rows.map((row) => [row.id, row]));
}

export async function submissionImages(submissionIds: string[]) {
  const grouped = new Map<string, ImageMeta[]>();
  if (!submissionIds.length) return grouped;
  const rows = await db.select({
    id: eventSubmissionImages.id,
    submissionId: eventSubmissionImages.submissionId,
    width: eventSubmissionImages.width,
    height: eventSubmissionImages.height,
    blurhash: eventSubmissionImages.blurhash,
  }).from(eventSubmissionImages).where(inArray(eventSubmissionImages.submissionId, submissionIds));
  for (const row of rows) {
    if (!row.submissionId) continue;
    const list = grouped.get(row.submissionId) ?? [];
    list.push({ id: row.id, width: row.width, height: row.height, blurhash: row.blurhash });
    grouped.set(row.submissionId, list);
  }
  return grouped;
}

export async function voteCounts(eventId: string) {
  const rows = await db.select({ submissionId: eventVotes.submissionId, votes: count() })
    .from(eventVotes).where(eq(eventVotes.eventId, eventId)).groupBy(eventVotes.submissionId);
  return new Map(rows.map((row) => [row.submissionId, row.votes]));
}

export async function submissionAuthors(userIds: string[]) {
  const rows = userIds.length ? await db.select(userSelection).from(users).where(inArray(users.id, userIds)) : [];
  return new Map(rows.map((row) => [row.id, row]));
}

export async function requireAccountAge(database: typeof db | Transaction, userId: string, days: number) {
  if (days <= 0) return;
  const [row] = await database.select({ createdAt: users.createdAt }).from(users).where(eq(users.id, userId));
  if (!row || row.createdAt.getTime() > Date.now() - days * 24 * 60 * 60 * 1000)
    throw new AuthError(403, "account_too_new");
}

export async function lockUserEvent(tx: Transaction, eventId: string, userId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`event:${eventId}:${userId}`}, 0))`);
}

export async function countSubmissions(tx: Transaction, eventId: string, userId: string) {
  const [row] = await tx.select({ value: count() }).from(eventSubmissions).where(and(
    eq(eventSubmissions.eventId, eventId),
    eq(eventSubmissions.userId, userId),
    sql`${eventSubmissions.status} <> 'withdrawn'`,
  ));
  return row.value;
}

export async function expirePendingImages(tx: Transaction, uploaderId: string) {
  await tx.delete(eventSubmissionImages).where(and(
    eq(eventSubmissionImages.uploaderId, uploaderId),
    isNull(eventSubmissionImages.submissionId),
    sql`${eventSubmissionImages.expiresAt} <= now()`,
  ));
}
