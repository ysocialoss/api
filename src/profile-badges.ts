import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
export const badgeIconDirectory = join(dirname(require.resolve("lucide-static/package.json")), "icons");
const badgeIconNames = new Set(readdirSync(badgeIconDirectory)
  .filter((file) => /^[a-z0-9]+(?:-[a-z0-9]+)*\.svg$/.test(file))
  .map((file) => file.slice(0, -4))
  .sort());

export const badgeTones = ["green", "blue", "amber", "red", "pink", "violet", "teal", "gray"] as const;
export type BadgeTone = (typeof badgeTones)[number];

export const badgePresets = [
  { key: "moderator", label: "Moderator", icon: "shield-check", tooltip: "Helps keep ysocial safe", tone: "blue", rare: true },
  { key: "developer", label: "Developer", icon: "terminal", tooltip: "Developed this", tone: "green", rare: true },
  { key: "og", label: "OG", icon: "gem", tooltip: "Joined before the big migration", tone: "amber", rare: false },
  { key: "bug-hunter", label: "Bug Hunter", icon: "bug", tooltip: "Helped find and report bugs", tone: "red", rare: false },
  { key: "community-contributor", label: "Community Contributor", icon: "heart-handshake", tooltip: "Contributed to the community", tone: "pink", rare: false },
  { key: "event-winner", label: "Event Winner", icon: "trophy", tooltip: "Won a community event", tone: "violet", rare: false },
] as const satisfies readonly {
  key: string;
  label: string;
  icon: string;
  tooltip: string;
  tone: BadgeTone;
  rare: boolean;
}[];

export type BadgeKey = (typeof badgePresets)[number]["key"];
export const badgeKeys = badgePresets.map((preset) => preset.key) as [BadgeKey, ...BadgeKey[]];
export const isBadgeIcon = (icon: string) => badgeIconNames.has(icon);

export type StoredBadge =
  | { id: string; key: BadgeKey }
  | { id: string; icon: string; tooltip: string };

export type ResolvedBadge = {
  id: string;
  key: BadgeKey | "custom";
  label: string;
  icon: string;
  tooltip: string;
  tone: BadgeTone;
  rare: boolean;
};

const presetsByKey = new Map<string, (typeof badgePresets)[number]>(badgePresets.map((preset) => [preset.key, preset]));

export function resolveBadge(badge: StoredBadge): ResolvedBadge {
  if ("key" in badge) {
    const preset = presetsByKey.get(badge.key);
    if (preset) return { id: badge.id, ...preset };
  }
  const custom = badge as { icon?: string; tooltip?: string };
  return {
    id: badge.id,
    key: "custom",
    label: custom.tooltip ?? "Badge",
    icon: custom.icon ?? "badge",
    tooltip: custom.tooltip ?? "Badge",
    tone: "gray",
    rare: false,
  };
}

export const resolveBadges = (badges: readonly StoredBadge[]) => badges.map(resolveBadge);
export const hasBadgeKey = (badges: readonly StoredBadge[], key: BadgeKey) =>
  badges.some((badge) => "key" in badge && badge.key === key);
