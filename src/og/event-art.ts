const svg = (body: string) => `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">${body}</svg>`).toString("base64")}`;

const gradient = (id: string, from: string, to: string, middle?: string) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/>${middle ? `<stop offset="0.55" stop-color="${middle}"/>` : ""}<stop offset="1" stop-color="${to}"/></linearGradient>`;

export const trophyArt = svg(`<defs>${gradient("g", "#FFE9A3", "#F08A0C", "#FFC83D")}${gradient("b", "#FFB02E", "#D9730D")}${gradient("p", "#F9A8D4", "#C026D3")}</defs>
<path d="M30 28c-14 0-20 8-18 18 2 10 12 18 26 20" fill="none" stroke="url(#b)" stroke-width="7" stroke-linecap="round"/>
<path d="M90 28c14 0 20 8 18 18-2 10-12 18-26 20" fill="none" stroke="url(#b)" stroke-width="7" stroke-linecap="round"/>
<path d="M28 14h64c0 30-4 52-32 58C32 66 28 44 28 14Z" fill="url(#g)"/>
<path d="M38 20c-1 22 3 38 14 46" fill="none" stroke="#fff" stroke-opacity="0.55" stroke-width="5" stroke-linecap="round"/>
<rect x="54" y="70" width="12" height="18" rx="3" fill="url(#b)"/>
<ellipse cx="60" cy="102" rx="30" ry="10" fill="#D9730D"/><ellipse cx="60" cy="98" rx="30" ry="10" fill="url(#g)"/>
<circle cx="46" cy="36" r="6" fill="url(#p)"/><circle cx="60" cy="42" r="6" fill="url(#p)"/><circle cx="74" cy="36" r="6" fill="url(#p)"/>`);

export const coinArt = svg(`<defs>${gradient("r", "#F5D0FE", "#A21CAF")}${gradient("f", "#EDE9FE", "#8B5CF6")}${gradient("h", "#FDA4AF", "#E11D48")}</defs>
<circle cx="60" cy="60" r="52" fill="url(#r)"/><circle cx="60" cy="60" r="43" fill="url(#f)"/>
<path d="M60 86C34 68 32 52 40 44c7-7 16-3 20 4 4-7 13-11 20-4 8 8 6 24-20 42Z" fill="url(#h)"/>
<path d="M36 40c6-14 22-18 34-12" fill="none" stroke="#fff" stroke-opacity="0.6" stroke-width="5" stroke-linecap="round"/>`);

export const starArt = svg(`<defs>${gradient("s", "#FEF3A6", "#F97316", "#FBBF24")}</defs>
<path d="M60 8l14.4 32.6 35.4 3.4-26.6 23.4 7.8 34.8L60 84.6 33 102.2l7.8-34.8L14.2 44l35.4-3.4L60 8Z" fill="url(#s)" stroke="#FBBF24" stroke-width="8" stroke-linejoin="round"/>
<path d="M44 38l8-18" fill="none" stroke="#fff" stroke-opacity="0.65" stroke-width="6" stroke-linecap="round"/>`);

export const heartArt = svg(`<defs>${gradient("h", "#FDA4AF", "#BE123C", "#FB4F7A")}</defs>
<path d="M60 104C16 74 8 46 24 28c13-14 30-8 36 6 6-14 23-20 36-6 16 18 8 46-36 76Z" fill="url(#h)"/>
<path d="M26 44c2-10 10-16 20-14" fill="none" stroke="#fff" stroke-opacity="0.6" stroke-width="6" stroke-linecap="round"/>`);

export const sparkleArt = (from: string, to: string) =>
  svg(`<defs>${gradient("s", from, to)}</defs><path d="M60 6C64 40 80 56 114 60 80 64 64 80 60 114 56 80 40 64 6 60 40 56 56 40 60 6Z" fill="url(#s)"/>`);
