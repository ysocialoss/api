import { coinArt, heartArt, sparkleArt, starArt, trophyArt } from "./event-art.ts";
import { h, renderCard, type Node } from "./kit.ts";
import { excerpt, stripUnrenderable } from "./text.ts";

export type OgEvent = {
  title: string;
  tagline: string;
};


const sticker = (src: string, size: number, left: number, top: number, rotate: number): Node => ({
  type: "img",
  props: {
    src,
    width: size,
    height: size,
    style: { position: "absolute", left, top, transform: `rotate(${rotate}deg)` },
  },
});

function card(event: OgEvent): Node[] {
  const title = excerpt(stripUnrenderable(event.title), 70);
  const tagline = excerpt(stripUnrenderable(event.tagline), 120);
  const size = title.length <= 22 ? 96 : title.length <= 40 ? 78 : 62;
  return [
    sticker(trophyArt, 310, 790, 120, -10),
    sticker(coinArt, 190, 1000, 50, 14),
    sticker(starArt, 160, 880, 430, 12),
    sticker(heartArt, 120, 1050, 400, -10),
    sticker(sparkleArt("#CFFAFE", "#22A7F0"), 60, 770, 100, 0),
    sticker(sparkleArt("#FBCFE8", "#EC4899"), 56, 1090, 290, 0),
    h(
      "div",
      { position: "absolute", top: 170, left: 56, width: 680, height: 400, flexDirection: "column" },
      [
        h(
          "div",
          { fontSize: size, fontWeight: 700, letterSpacing: -2, lineHeight: 1.05, overflow: "hidden", wordBreak: "break-word" },
          title,
        ),
        tagline
          ? h("div", { marginTop: 22, fontSize: 34, color: "#a3a3a3", fontWeight: 700, lineHeight: 1.25, overflow: "hidden" }, tagline)
          : null,
      ],
    ),
  ];
}

export function renderEventCard(event: OgEvent) {
  return renderCard(card(event));
}
