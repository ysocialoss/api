import assert from "node:assert/strict";
import test from "node:test";
import { computeStage, eventPhase, stageRules, validateStageTimes } from "../src/event-stage.ts";
import { fieldsCompatible, fieldsSchema, slugSchema, submissionSchema } from "../src/event-schema.ts";

const at = (hours) => new Date(Date.UTC(2030, 0, 1, hours));
const stage = (id, kind, from, to) => ({ id, kind, title: id, blurb: "", startsAt: at(from), endsAt: at(to) });
const stages = [stage("vote", "voting", 20, 30), stage("send", "submission", 0, 10), stage("look", "review", 10, 20)];

test("the current stage follows the clock regardless of input order", () => {
  assert.equal(computeStage(stages, null, at(5)).current.id, "send");
  assert.equal(computeStage(stages, null, at(10)).current.id, "look");
  assert.equal(computeStage(stages, null, at(29)).current.id, "vote");
  assert.deepEqual(computeStage(stages, null, at(5)).stages.map((s) => s.id), ["send", "look", "vote"]);
  assert.equal(computeStage(stages, null, at(5)).next.id, "look");
  assert.equal(computeStage(stages, null, at(29)).next, null);
});

test("gaps and the ends of the schedule have no current stage", () => {
  const gapped = [stage("send", "submission", 0, 10), stage("vote", "voting", 12, 20)];
  const inGap = computeStage(gapped, null, at(11));
  assert.equal(inGap.current, null);
  assert.equal(inGap.next.id, "vote");
  assert.equal(computeStage(gapped, null, at(-1)).next.id, "send");
  assert.equal(computeStage(gapped, null, at(25)).current, null);
});

test("an override forces a stage and reports it", () => {
  const forced = computeStage(stages, "vote", at(1));
  assert.equal(forced.current.id, "vote");
  assert.equal(forced.overridden, true);
  assert.equal(computeStage(stages, "missing", at(1)).current.id, "send");
  assert.equal(computeStage(stages, "missing", at(1)).overridden, false);
});

test("kinds decide what users may do", () => {
  assert.deepEqual(Object.entries(stageRules).filter(([, rule]) => rule.submit).map(([kind]) => kind), ["submission"]);
  assert.deepEqual(Object.entries(stageRules).filter(([, rule]) => rule.vote).map(([kind]) => kind), ["voting"]);
  assert.deepEqual(Object.entries(stageRules).filter(([, rule]) => rule.gallery).map(([kind]) => kind), ["voting", "results"]);
});

test("phases group events for the list", () => {
  const phase = (hours, flags = {}, override = null, input = stages) =>
    eventPhase(computeStage(input, override, at(hours)), { resultsPublished: false, archived: false, ...flags }, at(hours));
  assert.equal(phase(-5), "upcoming");
  assert.equal(phase(5), "live");
  assert.equal(phase(15), "judging");
  assert.equal(phase(25), "judging");
  assert.equal(phase(40), "ended");
  assert.equal(phase(5, { resultsPublished: true }), "ended");
  assert.equal(phase(5, { archived: true }), "ended");
  assert.equal(phase(5, {}, "look"), "judging");
  assert.equal(phase(5, {}, null, []), "upcoming");
  const gapped = [stage("send", "submission", 0, 10), stage("vote", "voting", 12, 20)];
  assert.equal(phase(11, {}, null, gapped), "live");
});

test("stage schedules must not overlap", () => {
  assert.equal(validateStageTimes(stages), true);
  assert.equal(validateStageTimes([stage("a", "info", 0, 10), stage("b", "info", 9, 20)]), false);
  assert.equal(validateStageTimes([stage("a", "info", 5, 5)]), false);
  assert.equal(validateStageTimes([]), true);
});

test("slugs are lowercase, bounded and not reserved", () => {
  for (const slug of ["logo-contest", "a1", "2031"]) assert.equal(slugSchema.safeParse(slug).success, true, slug);
  for (const slug of ["a", "-x", "Logo", "x_y", "new", "admin", "api", "x".repeat(50)]) assert.equal(slugSchema.safeParse(slug).success, false, slug);
});

test("submissions are validated against the event's fields", () => {
  const fields = fieldsSchema.parse([
    { key: "name", label: "Name", type: "text", required: true, maxLength: 10 },
    { key: "pitch", label: "Pitch", type: "longtext", required: false },
    { key: "site", label: "Site", type: "url", required: false },
    { key: "logo", label: "Logo", type: "image", required: true },
    { key: "kind", label: "Kind", type: "select", required: true, choices: ["flat", "3d"] },
    { key: "rules", label: "Rules", type: "checkbox", required: true },
  ]);
  const schema = submissionSchema(fields);
  const logo = "3b0f4a3e-6f0a-4a39-8d4e-2f9a0f0f6a11";
  const valid = { name: " Sun ", logo, kind: "flat", rules: true, site: "https://example.com", pitch: "" };
  assert.deepEqual(schema.parse(valid), { name: "Sun", logo, kind: "flat", rules: true, site: "https://example.com" });
  for (const bad of [
    { ...valid, name: "" },
    { ...valid, name: "x".repeat(11) },
    { ...valid, kind: "round" },
    { ...valid, rules: false },
    { ...valid, logo: "nope" },
    { ...valid, site: "javascript:alert(1)" },
    { ...valid, extra: "x" },
    { ...valid, name: "a\u0000b" },
    { name: "x", logo, kind: "flat" },
  ]) assert.equal(schema.safeParse(bad).success, false, JSON.stringify(bad));
});

test("field definitions are checked", () => {
  const field = { key: "k", label: "K", type: "text", required: false };
  assert.equal(fieldsSchema.safeParse([field]).success, true);
  assert.equal(fieldsSchema.safeParse([field, field]).success, false);
  assert.equal(fieldsSchema.safeParse([{ ...field, type: "select" }]).success, false);
  assert.equal(fieldsSchema.safeParse([{ ...field, type: "select", choices: ["a", "a"] }]).success, false);
  assert.equal(fieldsSchema.safeParse([{ ...field, choices: ["a", "b"] }]).success, false);
  assert.equal(fieldsSchema.safeParse([{ ...field, type: "image", maxLength: 5 }]).success, false);
  assert.equal(fieldsSchema.safeParse([{ ...field, key: "Bad" }]).success, false);
  assert.equal(fieldsSchema.safeParse(Array.from({ length: 21 }, (_, i) => ({ ...field, key: `k${i}` }))).success, false);
});

test("existing fields cannot be removed or retyped once locked in", () => {
  const before = [{ key: "a", label: "A", type: "text", required: true }];
  assert.equal(fieldsCompatible(before, [...before, { key: "b", label: "B", type: "text", required: false }]), true);
  assert.equal(fieldsCompatible(before, [{ ...before[0], label: "Renamed", required: false }]), true);
  assert.equal(fieldsCompatible(before, []), false);
  assert.equal(fieldsCompatible(before, [{ ...before[0], type: "longtext" }]), false);
});
