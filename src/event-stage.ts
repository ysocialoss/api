export const stageKinds = ["info", "submission", "review", "voting", "results"] as const;
export type StageKind = (typeof stageKinds)[number];

export type StageLike = {
  id: string;
  kind: StageKind;
  title: string;
  blurb: string;
  startsAt: Date;
  endsAt: Date;
};

export const stageRules: Record<StageKind, { submit: boolean; vote: boolean; gallery: boolean }> = {
  info: { submit: false, vote: false, gallery: false },
  submission: { submit: true, vote: false, gallery: false },
  review: { submit: false, vote: false, gallery: false },
  voting: { submit: false, vote: true, gallery: true },
  results: { submit: false, vote: false, gallery: true },
};

export type StageState = {
  stages: StageLike[];
  current: StageLike | null;
  next: StageLike | null;
  overridden: boolean;
};

export function orderStages<T extends { startsAt: Date }>(stages: readonly T[]) {
  return [...stages].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}

export function computeStage(stagesInput: readonly StageLike[], overrideId: string | null, now: Date): StageState {
  const stages = orderStages(stagesInput);
  const forced = overrideId ? stages.find((stage) => stage.id === overrideId) : undefined;
  const current = forced ?? stages.find((stage) => stage.startsAt <= now && now < stage.endsAt) ?? null;
  const after = current ? stages.indexOf(current) + 1 : -1;
  const next = current ? (stages[after] ?? null) : (stages.find((stage) => stage.startsAt > now) ?? null);
  return { stages, current, next, overridden: Boolean(forced) };
}

export type EventPhase = "upcoming" | "live" | "judging" | "ended";

export function eventPhase(
  state: StageState,
  { resultsPublished, archived }: { resultsPublished: boolean; archived: boolean },
  now: Date,
): EventPhase {
  if (archived || resultsPublished) return "ended";
  const { stages, current } = state;
  if (!stages.length) return "upcoming";
  if (current) return current.kind === "review" || current.kind === "voting" ? "judging" : "live";
  if (now < stages[0].startsAt) return "upcoming";
  if (now >= stages[stages.length - 1].endsAt) return "ended";
  return "live";
}

export function validateStageTimes(stages: readonly { startsAt: Date; endsAt: Date }[]) {
  const ordered = orderStages(stages);
  for (let i = 0; i < ordered.length; i += 1) {
    if (!(ordered[i].endsAt > ordered[i].startsAt)) return false;
    if (i > 0 && ordered[i].startsAt < ordered[i - 1].endsAt) return false;
  }
  return true;
}
