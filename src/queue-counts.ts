export type QueueRow = Record<"reports" | "appeals" | "waitlist" | "flags" | "contact" | "safety", unknown>;

const count = (value: unknown) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
};

export function shapeQueueCounts(row: QueueRow, isAdmin: boolean) {
  return {
    reports: count(row.reports),
    appeals: count(row.appeals),
    waitlist: count(row.waitlist),
    flags: count(row.flags),
    contact: isAdmin ? count(row.contact) : null,
    safety: isAdmin ? count(row.safety) : null,
  };
}
