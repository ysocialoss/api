import type { notifications } from "./db/schema.ts";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const descriptions = {
  like: (target: string) => `liked your ${target}`,
  repost: (target: string) => `reposted your ${target}`,
  friends_repost: (target: string) => `reposted your ${target} to friends`,
  quote: () => "quoted your post",
  reply: () => "replied to your post",
  follow: () => "followed you",
  friend: () => "is now your friend",
  mention: () => "mentioned you in a post",
  voice_chat_invite: () => "invited you to a voice chat",
};

export function notificationPreview(content: string, hasGif = false, hasVoice = false, hasSong = false) {
  const text = content.replace(/\s+/gu, " ").trim();
  if (!text && hasVoice) return "Voice message";
  if (!text && hasGif) return "GIF";
  if (!text && hasSong) return "Song";
  const characters = Array.from(graphemes.segment(text), (part) => part.segment);
  return characters.length > 160
    ? `${characters.slice(0, 159).join("")}…`
    : text;
}

export function pushNotificationContent({ notification, actor, content, hideContent, hasGif, hasVoice, hasSong = false, onReply = false, group = null }: {
  notification: Pick<typeof notifications.$inferSelect, "id" | "kind" | "conversationId" | "postId" | "recipientId">;
  actor: { displayName: string; handle: string; avatarUrl: string | null };
  content: string | null;
  hideContent: boolean;
  hasGif: boolean;
  hasVoice: boolean;
  hasSong?: boolean;
  onReply?: boolean;
  /** The group's name ("" when unnamed) for group chats, null for direct chats. */
  group?: string | null;
}) {
  const { id, kind, conversationId, postId } = notification;
  const base = { id, title: "ysocial" };
  if (kind === "dm_call") {
    const caller = actor.displayName || actor.handle;
    return {
      ...base,
      body: group === null ? `${caller} is calling you` : `${caller} is calling in ${group || "a group chat"}`,
      icon: actor.avatarUrl ?? "/favicon.png",
      url: conversationId ? `/messages/${conversationId}` : "/messages",
    };
  }
  if (kind === "dm_invite" || kind === "dm_message") {
    return {
      ...base,
      body: group === null
        ? kind === "dm_invite" ? "New chat invite" : "New message"
        : kind === "dm_invite" ? "New group invite" : group && !hideContent ? `New message in ${group}` : "New group message",
      icon: "/favicon.png",
      url: conversationId ? `/messages/${conversationId}` : "/messages",
      ...(kind === "dm_message" && !hideContent ? { chatRecipient: notification.recipientId } : {}),
    };
  }
  const summary = `${actor.displayName || actor.handle} ${descriptions[kind](onReply ? "reply" : "post")}`;
  const preview = !hideContent && (kind === "reply" || kind === "mention") && content !== null
    ? notificationPreview(content, hasGif, hasVoice, hasSong)
    : null;
  return {
    ...base,
    body: preview ? `${summary}\n${preview}` : summary,
    icon: actor.avatarUrl ?? "/favicon.png",
    url: postId ? `/posts/${postId}` : `/@${actor.handle}`,
  };
}
