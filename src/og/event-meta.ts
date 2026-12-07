import { excerpt } from "./text.ts";

export function eventMeta(event: { slug: string; title: string; tagline: string; description: string }, origin: string) {
  return {
    title: `${event.title} on ysocial`,
    description: excerpt(event.tagline || event.description, 200) || "A community event on ysocial",
    url: `${origin}/events/${event.slug}`,
    image: `${origin}/api/og/events/${event.slug}.png`,
  };
}
