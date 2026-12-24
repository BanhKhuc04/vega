/** Lower case, no diacritics (đ → d, CO₂ → co2), no punctuation, single spaces: "Phòng mấy độ?" → "phong may do". */
export function fold(s: string): string {
  return s
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * The wake word left at the start of a transcript, as STT hears it (review r2 R6): "Hey Vegas", "Hai Vegas", "Hoi Vegas",
 * "Hây Vegas", "Hey Vega", "Vegas ơi", "Vê ga ơi,". Only with the name: a bare "hi" is a greeting, not a wake word.
 */
const WAKE = /^\s*(?:(?:hey|hây|hay|hai|hoi|hôi|hơi|này|ê|ok|okay|hi|hello)[\s,]+)?(?:vegas?|vê[\s-]?gas?)(?:[\s,]+(?:ơi|oi))?(?=[\s,.!?:]|$)[\s,.!?:]*/iu;
/** `text` without a leading wake word; the rest as said (an empty string when it was only the wake word). */
export const stripWake = (text: string) => text.normalize('NFC').replace(WAKE, '');

/** Wraps outside content (a log, an email, a web page) so it cannot close its own tag. */
export const wrapExternal = (x: { source: string; content: string }) =>
  `<external source="${x.source.replace(/[^\w.-]/g, '')}">\n${x.content.replace(/<\/?external/gi, '‹external')}\n</external>`;

/** Cuts `s` to `max` characters on a word boundary, with an ellipsis. */
export function clip(s: string, max: number): string {
  const t = s.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > 0 ? cut.slice(0, sp) : cut).trimEnd()}…`;
}
