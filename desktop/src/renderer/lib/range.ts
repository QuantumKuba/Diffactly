/** A UTF-16 range, the units of JavaScript strings and of the engine (NSRange). */
export type Range = { location: number; length: number };

export const NOT_FOUND = -1;
export const range = (location: number, length: number): Range => ({ location, length });
export const maxRange = (r: Range) => r.location + r.length;
export const rangeEquals = (a: Range | undefined | null, b: Range | undefined | null) =>
  !!a && !!b && a.location === b.location && a.length === b.length;
export function intersection(a: Range, b: Range): Range {
  const start = Math.max(a.location, b.location), end = Math.min(maxRange(a), maxRange(b));
  return end > start ? range(start, end - start) : range(start, 0);
}
export const intersects = (a: Range, b: Range) => intersection(a, b).length > 0;
export const contains = (outer: Range, inner: Range) => outer.location <= inner.location && maxRange(inner) <= maxRange(outer);
export const substring = (text: string, r: Range) => text.slice(r.location, maxRange(r));
export const isValid = (r: Range, text: string) => r.location >= 0 && maxRange(r) <= text.length;
