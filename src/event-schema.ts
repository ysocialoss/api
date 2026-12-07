import { z } from "zod";
import type { EventField, EventSettings } from "./db/schema.ts";
import { stageKinds } from "./event-stage.ts";

const reservedSlugs = new Set(["new", "admin", "api", "edit", "events", "archive"]);

export const slugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{1,48}$/).refine((slug) => !reservedSlugs.has(slug));

const noNull = (value: string) => !value.includes("\u0000");

const text = (max: number) => z.string().max(max).refine(noNull);

export const eventContentSchema = {
  title: text(120).trim().min(1),
  tagline: text(200).trim(),
  description: text(20000),
  rules: text(20000),
  reward: text(20000),
};

export const defaultEventSettings: EventSettings = {
  maxSubmissionsPerUser: 1,
  votesPerUser: 3,
  showLiveCounts: false,
  anonymize: false,
  requireReview: true,
  minAccountAgeDays: 0,
};

export const eventSettingsSchema = z.strictObject({
  maxSubmissionsPerUser: z.number().int().min(1).max(10),
  votesPerUser: z.number().int().min(1).max(100).nullable(),
  showLiveCounts: z.boolean(),
  anonymize: z.boolean(),
  requireReview: z.boolean(),
  minAccountAgeDays: z.number().int().min(0).max(365),
});

export const fieldTypes = ["text", "longtext", "url", "image", "select", "checkbox"] as const;

const fieldSchema = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/),
  label: text(80).trim().min(1),
  type: z.enum(fieldTypes),
  required: z.boolean(),
  help: text(300).trim().optional(),
  maxLength: z.number().int().min(1).max(20000).optional(),
  choices: z.array(text(80).trim().min(1)).min(2).max(20).optional(),
}).refine((field) => (field.type === "select") === Boolean(field.choices), { path: ["choices"] })
  .refine((field) => !field.maxLength || field.type === "text" || field.type === "longtext", { path: ["maxLength"] })
  .refine((field) => !field.choices || new Set(field.choices).size === field.choices.length, { path: ["choices"] });

export const fieldsSchema = z.array(fieldSchema).max(20)
  .refine((fields) => new Set(fields.map((field) => field.key)).size === fields.length);

export const stageInputSchema = z.strictObject({
  id: z.uuid().optional(),
  kind: z.enum(stageKinds),
  title: text(80).trim().min(1),
  blurb: text(500).trim(),
  startsAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
  endsAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
});

export const stagesSchema = z.array(stageInputSchema).max(12);

function httpUrl(value: string) {
  try {
    const { protocol } = new URL(value);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

function valueSchema(field: EventField): z.ZodType<string | boolean> {
  switch (field.type) {
    case "text":
      return text(field.maxLength ?? 200).trim();
    case "longtext":
      return text(field.maxLength ?? 5000).trim();
    case "url":
      return text(500).trim().refine((value) => value === "" || httpUrl(value));
    case "image":
      return z.uuid();
    case "select": {
      const choices = field.choices ?? [];
      return z.string().refine((value) => choices.includes(value));
    }
    case "checkbox":
      return z.boolean();
  }
}

export function submissionSchema(fields: readonly EventField[]) {
  const shape: Record<string, z.ZodType<string | boolean>> = {};
  for (const field of fields) {
    const base = valueSchema(field);
    shape[field.key] = field.required
      ? base.refine((value) => (typeof value === "boolean" ? value : value !== ""))
      : base.optional() as z.ZodType<string | boolean>;
  }
  return z.strictObject(shape).transform((data) => {
    const cleaned: Record<string, string | boolean> = {};
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined || value === "" || value === false) continue;
      cleaned[key] = value as string | boolean;
    }
    return cleaned;
  });
}

export function imageIdsOf(fields: readonly EventField[], data: Record<string, string | boolean>) {
  return fields.flatMap((field) => {
    const value = data[field.key];
    return field.type === "image" && typeof value === "string" ? [value] : [];
  });
}

export function fieldsCompatible(before: readonly EventField[], after: readonly EventField[]) {
  const next = new Map(after.map((field) => [field.key, field]));
  return before.every((field) => next.get(field.key)?.type === field.type);
}
