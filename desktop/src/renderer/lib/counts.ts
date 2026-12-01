import type { TextCounts } from "./engine";

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Same rules as DiffactlyCore's TextCounts (kept here so selections count instantly). */
export function textCounts(text: string): TextCounts {
  let words = 0, newlines = 0, inWord = false, last = "";
  for (const ch of text) {
    if (/\s/u.test(ch)) inWord = false;
    else if (!inWord) { inWord = true; words++; }
    if (ch === "\n") newlines++;
    last = ch;
  }
  let characters = 0;
  if (text.length < 200_000) for (const _ of segmenter.segment(text)) characters++;
  else characters = [...text].length; // shortcut: code points, not graphemes, for very long selections
  return { words, characters, lines: last === "" ? 0 : newlines + (last === "\n" ? 0 : 1) };
}

export const plural = (n: number, noun: string) => `${n.toLocaleString()} ${noun}${n === 1 ? "" : "s"}`;
