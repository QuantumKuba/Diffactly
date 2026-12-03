export type DiffLevel = "smart" | "word" | "character";
export type RowKind = "unchanged" | "modified" | "removed" | "added";
export type TextTransform = "lowercase" | "sort" | "join" | "trim";

export interface DiffOptions {
  level: DiffLevel;
  ignoreWhitespace: boolean;
  ignoreCase: boolean;
  ignoreQuotes: boolean;
  ignoreDashes: boolean;
  detectMoves: boolean;
}

export const DEFAULT_DIFF_OPTIONS: DiffOptions = {
  level: "smart",
  ignoreWhitespace: false,
  ignoreCase: false,
  ignoreQuotes: false,
  ignoreDashes: false,
  detectMoves: true,
};

export interface DiffSegment {
  text: string;
  changed: boolean;
}

export interface DiffLine {
  number: number;
  text: string;
  segments: DiffSegment[];
}

export interface DiffRow {
  id: number;
  kind: RowKind;
  left: DiffLine | null;
  right: DiffLine | null;
  moveId: number | null;
  hasIgnoredDifferences: boolean;
}

export interface DiffMove {
  id: number;
  fromStart: number;
  fromEnd: number;
  toStart: number;
  toEnd: number;
  similarity: number;
}

export interface DiffHunk {
  id: number;
  startRow: number;
  endRow: number; // exclusive
}

export interface DiffStats {
  leftLineCount: number;
  rightLineCount: number;
  leftWordCount: number;
  rightWordCount: number;
  unchangedLines: number;
  modifiedLines: number;
  removedLines: number;
  addedLines: number;
  movedLines: number;
  removedWords: number;
  addedWords: number;
  similarity: number;
  changeCount: number;
}

export interface DiffResult {
  rows: DiffRow[];
  hunks: DiffHunk[];
  moves: DiffMove[];
  stats: DiffStats;
}

const QUOTE_RE = /['"`´‘’‚‛“”„‟′″«»‹›]/g;
const DASH_RE = /[-‐‑‒–—―−﹘﹣－]/g;
const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;
const SPACE_RE = /\s/;

export function splitLines(text: string): { lines: string[]; hasTrailingNewline: boolean } {
  if (text.length === 0) {
    return { lines: [], hasTrailingNewline: false };
  }
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const hasTrailingNewline = normalized.endsWith("\n");
  const raw = normalized.split("\n");
  if (hasTrailingNewline) raw.pop();
  return { lines: raw, hasTrailingNewline };
}

export function countWords(text: string): number {
  let count = 0;
  let inWord = false;
  for (const ch of text) {
    const isWord = WORD_CHAR_RE.test(ch);
    if (isWord && !inWord) count++;
    inWord = isWord;
  }
  return count;
}

function foldString(s: string, options: DiffOptions): string {
  let out = options.ignoreCase ? s.toLowerCase() : s;
  if (options.ignoreQuotes) out = out.replace(QUOTE_RE, '"');
  if (options.ignoreDashes) out = out.replace(DASH_RE, "-");
  return out;
}

function lineKey(line: string, options: DiffOptions): string {
  let s = foldString(line, options);
  if (options.ignoreWhitespace) {
    s = s.replace(/\s+/g, "");
  } else {
    s = s.trim();
  }
  return s;
}

function contentKey(s: string, options: DiffOptions): string {
  let out = foldString(s, options);
  if (options.ignoreWhitespace) out = out.replace(/\s+/g, "");
  return out;
}

function tokenKey(token: string, options: DiffOptions): string {
  if (options.ignoreWhitespace && /^\s+$/.test(token)) return " ";
  return foldString(token, options);
}

function tokenizeWords(text: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let kind: "word" | "space" | null = null;
  for (const ch of text) {
    const nextKind = SPACE_RE.test(ch) ? "space" : WORD_CHAR_RE.test(ch) ? "word" : "symbol";
    if (nextKind === "symbol") {
      if (current) {
        tokens.push(current);
        current = "";
      }
      tokens.push(ch);
      kind = null;
    } else if (nextKind === kind) {
      current += ch;
    } else {
      if (current) tokens.push(current);
      current = ch;
      kind = nextKind;
    }
  }
  if (current) tokens.push(current);
  return tokens;
}

type EditOp = "equal" | "delete" | "insert";
interface EditRun {
  op: EditOp;
  aStart: number;
  aEnd: number;
  bStart: number;
  bEnd: number;
}

function compressRuns(ops: Array<{ op: EditOp; a: number; b: number }>): EditRun[] {
  const runs: EditRun[] = [];
  for (const item of ops) {
    const prev = runs[runs.length - 1];
    if (prev && prev.op === item.op) {
      if (item.op !== "insert") prev.aEnd = item.a + 1;
      if (item.op !== "delete") prev.bEnd = item.b + 1;
    } else {
      runs.push({
        op: item.op,
        aStart: item.a,
        aEnd: item.op === "insert" ? item.a : item.a + 1,
        bStart: item.b,
        bEnd: item.op === "delete" ? item.b : item.b + 1,
      });
    }
  }
  return runs;
}

/**
 * Weighted LCS for moderate inputs; falls back to patience-anchored Myers for large files
 * so client-side diffs stay responsive even on multi-thousand-line files.
 */
function alignSequences(
  a: string[],
  b: string[],
  weightFn: (i: number, j: number) => number,
  cellLimit = 200_000
): EditRun[] {
  // Trim common prefix and suffix first for speed.
  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) prefix++;

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const aMidStart = prefix;
  const aMidEnd = a.length - suffix;
  const bMidStart = prefix;
  const bMidEnd = b.length - suffix;

  const runs: EditRun[] = [];
  if (prefix > 0) {
    runs.push({ op: "equal", aStart: 0, aEnd: prefix, bStart: 0, bEnd: prefix });
  }

  const n = aMidEnd - aMidStart;
  const m = bMidEnd - bMidStart;

  if (n === 0 && m > 0) {
    runs.push({ op: "insert", aStart: aMidStart, aEnd: aMidStart, bStart: bMidStart, bEnd: bMidEnd });
  } else if (m === 0 && n > 0) {
    runs.push({ op: "delete", aStart: aMidStart, aEnd: aMidEnd, bStart: bMidStart, bEnd: bMidStart });
  } else if (n > 0 && m > 0) {
    if (n * m <= cellLimit) {
      const midRuns = weightedLCS(a, b, aMidStart, aMidEnd, bMidStart, bMidEnd, weightFn);
      runs.push(...midRuns);
    } else {
      const midRuns = myersDiff(a, b, aMidStart, aMidEnd, bMidStart, bMidEnd);
      runs.push(...midRuns);
    }
  }

  if (suffix > 0) {
    runs.push({
      op: "equal",
      aStart: aMidEnd,
      aEnd: a.length,
      bStart: bMidEnd,
      bEnd: b.length,
    });
  }

  return runs;
}

function weightedLCS(
  a: string[],
  b: string[],
  a0: number,
  a1: number,
  b0: number,
  b1: number,
  weightFn: (i: number, j: number) => number
): EditRun[] {
  const n = a1 - a0;
  const m = b1 - b0;
  const cols = m + 1;
  const dp = new Float64Array((n + 1) * cols);
  const runLen = new Uint16Array((n + 1) * cols);
  const dir = new Uint8Array((n + 1) * cols); // 1 = diag (match), 2 = up (del), 3 = left (ins)

  for (let i = 1; i <= n; i++) {
    const ai = a[a0 + i - 1];
    for (let j = 1; j <= m; j++) {
      const idx = i * cols + j;
      let best = dp[(i - 1) * cols + j];
      let bestDir = 2;
      const leftVal = dp[i * cols + (j - 1)];
      if (leftVal > best) {
        best = leftVal;
        bestDir = 3;
      }
      if (ai === b[b0 + j - 1]) {
        const prevRun = runLen[(i - 1) * cols + (j - 1)];
        const bonus = Math.min(prevRun, 6) * 0.35;
        const cand = dp[(i - 1) * cols + (j - 1)] + weightFn(a0 + i - 1, b0 + j - 1) + bonus;
        if (cand >= best) {
          best = cand;
          bestDir = 1;
          runLen[idx] = Math.min(prevRun + 1, 65535);
        }
      }
      dp[idx] = best;
      dir[idx] = bestDir;
    }
  }

  const ops: Array<{ op: EditOp; a: number; b: number }> = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const d = i > 0 && j > 0 ? dir[i * cols + j] : i > 0 ? 2 : 3;
    if (d === 1) {
      ops.push({ op: "equal", a: a0 + i - 1, b: b0 + j - 1 });
      i--;
      j--;
    } else if (d === 2) {
      ops.push({ op: "delete", a: a0 + i - 1, b: b0 + j });
      i--;
    } else {
      ops.push({ op: "insert", a: a0 + i, b: b0 + j - 1 });
      j--;
    }
  }
  ops.reverse();
  return compressRuns(ops);
}

function myersDiff(
  a: string[],
  b: string[],
  a0: number,
  a1: number,
  b0: number,
  b1: number
): EditRun[] {
  const n = a1 - a0;
  const m = b1 - b0;
  const max = n + m;
  const offset = max;
  const v = new Int32Array(2 * max + 1);
  const trace: Int32Array[] = [];

  for (let d = 0; d <= max; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
        x = v[offset + k + 1];
      } else {
        x = v[offset + k - 1] + 1;
      }
      let y = x - k;
      while (x < n && y < m && a[a0 + x] === b[b0 + y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        // Backtrack
        const ops: Array<{ op: EditOp; a: number; b: number }> = [];
        let cx = n;
        let cy = m;
        for (let step = d; step > 0; step--) {
          const prevV = trace[step];
          const ck = cx - cy;
          let prevK: number;
          if (ck === -step || (ck !== step && prevV[offset + ck - 1] < prevV[offset + ck + 1])) {
            prevK = ck + 1;
          } else {
            prevK = ck - 1;
          }
          const prevX = prevV[offset + prevK];
          const prevY = prevX - prevK;
          while (cx > prevX && cy > prevY) {
            cx--;
            cy--;
            ops.push({ op: "equal", a: a0 + cx, b: b0 + cy });
          }
          if (cx === prevX) {
            cy--;
            ops.push({ op: "insert", a: a0 + cx, b: b0 + cy });
          } else {
            cx--;
            ops.push({ op: "delete", a: a0 + cx, b: b0 + cy });
          }
        }
        while (cx > 0 && cy > 0) {
          cx--;
          cy--;
          ops.push({ op: "equal", a: a0 + cx, b: b0 + cy });
        }
        ops.reverse();
        return compressRuns(ops);
      }
    }
  }
  return [
    { op: "delete", aStart: a0, aEnd: a1, bStart: b0, bEnd: b0 },
    { op: "insert", aStart: a1, aEnd: a1, bStart: b0, bEnd: b1 },
  ];
}

function bigrams(s: string): Map<string, number> {
  const map = new Map<string, number>();
  if (s.length < 2) {
    if (s.length === 1) map.set(s, 1);
    return map;
  }
  for (let i = 0; i < s.length - 1; i++) {
    const bg = s.slice(i, i + 2);
    map.set(bg, (map.get(bg) ?? 0) + 1);
  }
  return map;
}

function bigramSimilarity(a: Map<string, number>, b: Map<string, number>, lenA: number, lenB: number): number {
  if (lenA === 0 && lenB === 0) return 1;
  if (lenA === 0 || lenB === 0) return 0;
  let shared = 0;
  for (const [k, ca] of a) {
    const cb = b.get(k);
    if (cb) shared += Math.min(ca, cb);
  }
  const denom = Math.max(1, lenA - 1) + Math.max(1, lenB - 1);
  return Math.min(1, (2 * shared) / denom);
}

function pairLines(removed: string[], added: string[]): Array<[number, number]> {
  const n = removed.length;
  const m = added.length;
  if (n === 0 || m === 0) return [];
  const threshold = 0.38;

  const rb = removed.map(bigrams);
  const ab = added.map(bigrams);

  if (n === 1 && m === 1) {
    const sim = bigramSimilarity(rb[0], ab[0], removed[0].length, added[0].length);
    if (sim >= 0.18 || (removed[0].length < 40 && added[0].length < 40)) {
      return [[0, 0]];
    }
    return [];
  }

  if (n * m > 20_000) {
    const pairs: Array<[number, number]> = [];
    const lim = Math.min(n, m);
    for (let i = 0; i < lim; i++) {
      if (bigramSimilarity(rb[i], ab[i], removed[i].length, added[i].length) >= threshold) {
        pairs.push([i, i]);
      }
    }
    return pairs;
  }

  const cols = m + 1;
  const score = new Float64Array((n + 1) * cols);
  const choice = new Uint8Array((n + 1) * cols);

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      let best = score[(i - 1) * cols + j];
      let c = 1;
      const left = score[i * cols + (j - 1)];
      if (left > best) {
        best = left;
        c = 2;
      }
      const sim = bigramSimilarity(rb[i - 1], ab[j - 1], removed[i - 1].length, added[j - 1].length);
      if (sim >= threshold) {
        const cand = score[(i - 1) * cols + (j - 1)] + sim - 0.001 * Math.abs(i - j);
        if (cand > best) {
          best = cand;
          c = 0;
        }
      }
      score[i * cols + j] = best;
      choice[i * cols + j] = c;
    }
  }

  const pairs: Array<[number, number]> = [];
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const c = choice[i * cols + j];
    if (c === 0) {
      pairs.push([i - 1, j - 1]);
      i--;
      j--;
    } else if (c === 1) {
      i--;
    } else {
      j--;
    }
  }
  pairs.reverse();
  return pairs;
}

interface Piece {
  op: EditOp;
  left: string;
  right: string;
  ignored?: boolean;
}

function normalizePieces(pieces: Piece[]): Piece[] {
  const out: Piece[] = [];
  let i = 0;
  while (i < pieces.length) {
    if (pieces[i].op === "equal") {
      let left = pieces[i].left;
      let right = pieces[i].right;
      let ignored = !!pieces[i].ignored;
      i++;
      while (i < pieces.length && pieces[i].op === "equal") {
        left += pieces[i].left;
        right += pieces[i].right;
        ignored = ignored || !!pieces[i].ignored;
        i++;
      }
      if (left || right) out.push({ op: "equal", left, right, ignored });
    } else {
      let del = "";
      let ins = "";
      while (i < pieces.length && pieces[i].op !== "equal") {
        if (pieces[i].op === "delete") del += pieces[i].left;
        else ins += pieces[i].right;
        i++;
      }
      if (del) out.push({ op: "delete", left: del, right: "" });
      if (ins) out.push({ op: "insert", left: "", right: ins });
    }
  }
  return out;
}

function tokenPieces(
  lt: string[],
  rt: string[],
  options: DiffOptions,
  weightFn: (tok: string) => number
): Piece[] {
  const a = lt.map((t) => tokenKey(t, options));
  const b = rt.map((t) => tokenKey(t, options));
  const runs = alignSequences(a, b, (i) => weightFn(lt[i]), 60_000);
  return runs.map((run) => {
    if (run.op === "equal") {
      return {
        op: "equal",
        left: lt.slice(run.aStart, run.aEnd).join(""),
        right: rt.slice(run.bStart, run.bEnd).join(""),
      };
    }
    if (run.op === "delete") {
      return { op: "delete", left: lt.slice(run.aStart, run.aEnd).join(""), right: "" };
    }
    return { op: "insert", left: "", right: rt.slice(run.bStart, run.bEnd).join("") };
  });
}

function charPieces(l: string, r: string, options: DiffOptions): Piece[] {
  const lt = Array.from(l);
  const rt = Array.from(r);
  return tokenPieces(lt, rt, options, (tok) => (SPACE_RE.test(tok) ? 0.5 : 1));
}

function wordPieces(l: string, r: string, options: DiffOptions): Piece[] {
  const lt = tokenizeWords(l);
  const rt = tokenizeWords(r);
  return tokenPieces(lt, rt, options, (tok) => {
    if (/^\s+$/.test(tok)) return 0.2;
    if (!WORD_CHAR_RE.test(tok[0] ?? "")) return 0.6;
    return 1 + Math.log(1 + tok.length);
  });
}

function smartPieces(l: string, r: string, options: DiffOptions): Piece[] {
  const words = normalizePieces(wordPieces(l, r, options));
  const out: Piece[] = [];
  let i = 0;
  while (i < words.length) {
    if (words[i].op === "equal") {
      out.push(words[i]);
      i++;
      continue;
    }
    let removed = "";
    let inserted = "";
    while (i < words.length && words[i].op !== "equal") {
      removed += words[i].left;
      inserted += words[i].right;
      i++;
    }
    if (removed && inserted && removed.length + inserted.length <= 120) {
      const chars = normalizePieces(charPieces(removed, inserted, options));
      const shared = chars.reduce((sum, p) => (p.op === "equal" ? sum + p.left.length : sum), 0);
      const ratio = (2 * shared) / (removed.length + inserted.length);
      if (ratio >= 0.6) {
        out.push(...chars);
        continue;
      }
    }
    if (removed) out.push({ op: "delete", left: removed, right: "" });
    if (inserted) out.push({ op: "insert", left: "", right: inserted });
  }
  return normalizePieces(out);
}

function inlineDiff(
  l: string,
  r: string,
  options: DiffOptions
): {
  left: DiffSegment[];
  right: DiffSegment[];
  hasVisibleChange: boolean;
  hasIgnoredDifferences: boolean;
} {
  if (l === r) {
    return {
      left: [{ text: l, changed: false }],
      right: [{ text: r, changed: false }],
      hasVisibleChange: false,
      hasIgnoredDifferences: false,
    };
  }

  let pieces: Piece[];
  if (!l || !r) {
    pieces = [];
    if (l) pieces.push({ op: "delete", left: l, right: "" });
    if (r) pieces.push({ op: "insert", left: "", right: r });
  } else if (options.level === "character") {
    pieces = charPieces(l, r, options);
  } else if (options.level === "word") {
    pieces = wordPieces(l, r, options);
  } else {
    pieces = smartPieces(l, r, options);
  }

  // Collapse ignored-only regions.
  const norm = normalizePieces(pieces);
  const folded: Piece[] = [];
  let i = 0;
  while (i < norm.length) {
    if (norm[i].op === "equal") {
      folded.push({ ...norm[i], ignored: norm[i].left !== norm[i].right });
      i++;
      continue;
    }
    const start = i;
    let rem = "";
    let ins = "";
    while (i < norm.length && norm[i].op !== "equal") {
      rem += norm[i].left;
      ins += norm[i].right;
      i++;
    }
    if (contentKey(rem, options) === contentKey(ins, options)) {
      folded.push({ op: "equal", left: rem, right: ins, ignored: true });
    } else {
      for (let k = start; k < i; k++) folded.push(norm[k]);
    }
  }

  const finalPieces = normalizePieces(folded);
  const left: DiffSegment[] = [];
  const right: DiffSegment[] = [];
  let hasVisibleChange = false;
  let hasIgnoredDifferences = false;

  for (const p of finalPieces) {
    if (p.op === "equal") {
      if (p.ignored) hasIgnoredDifferences = true;
      if (p.left) left.push({ text: p.left, changed: false });
      if (p.right) right.push({ text: p.right, changed: false });
    } else if (p.op === "delete") {
      hasVisibleChange = true;
      left.push({ text: p.left, changed: true });
    } else {
      hasVisibleChange = true;
      right.push({ text: p.right, changed: true });
    }
  }

  if (left.length === 0) left.push({ text: "", changed: false });
  if (right.length === 0) right.push({ text: "", changed: false });

  return { left, right, hasVisibleChange, hasIgnoredDifferences };
}

function detectMoves(
  rows: DiffRow[],
  leftKeys: string[],
  rightKeys: string[],
  options: DiffOptions
): DiffMove[] {
  const removedIndices: number[] = [];
  const addedIndices: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].kind === "removed") removedIndices.push(i);
    else if (rows[i].kind === "added") addedIndices.push(i);
  }
  if (removedIndices.length === 0 || addedIndices.length === 0) return [];

  const remKeys = removedIndices.map((idx) => leftKeys[rows[idx].left!.number - 1]);
  const addKeys = addedIndices.map((idx) => rightKeys[rows[idx].right!.number - 1]);
  const remNums = removedIndices.map((idx) => rows[idx].left!.number);
  const addNums = addedIndices.map((idx) => rows[idx].right!.number);

  const usedRem = new Uint8Array(removedIndices.length);
  const usedAdd = new Uint8Array(addedIndices.length);
  const moves: DiffMove[] = [];

  const significant = (k: string) => k.length >= 2 && WORD_CHAR_RE.test(k);
  const follows = (nums: number[], idx: number) => idx > 0 && nums[idx] === nums[idx - 1] + 1;

  const recordMove = (rStart: number, rEnd: number, aStart: number, aEnd: number, similarity: number) => {
    const id = moves.length;
    for (let t = rStart; t < rEnd; t++) {
      usedRem[t] = 1;
      rows[removedIndices[t]].moveId = id;
    }
    for (let t = aStart; t < aEnd; t++) {
      usedAdd[t] = 1;
      rows[addedIndices[t]].moveId = id;
    }
    moves.push({
      id,
      fromStart: remNums[rStart],
      fromEnd: remNums[rEnd - 1],
      toStart: addNums[aStart],
      toEnd: addNums[aEnd - 1],
      similarity,
    });
    // Annotate moved lines with inline diffs against counterpart
    const rCount = rEnd - rStart;
    const aCount = aEnd - aStart;
    const pairs =
      rCount === aCount
        ? Array.from({ length: rCount }, (_, k): [number, number] => [k, k])
        : pairLines(remKeys.slice(rStart, rEnd), addKeys.slice(aStart, aEnd));

    for (const [pi, pj] of pairs) {
      const rRow = rows[removedIndices[rStart + pi]];
      const aRow = rows[addedIndices[aStart + pj]];
      const out = inlineDiff(rRow.left!.text, aRow.right!.text, options);
      rRow.left!.segments = out.left;
      aRow.right!.segments = out.right;
    }
  };

  // Pass 1: exact runs
  const addMap = new Map<string, number[]>();
  for (let q = 0; q < addKeys.length; q++) {
    if (!significant(addKeys[q])) continue;
    const list = addMap.get(addKeys[q]);
    if (list) list.push(q);
    else addMap.set(addKeys[q], [q]);
  }

  let p = 0;
  while (p < removedIndices.length) {
    if (usedRem[p]) {
      p++;
      continue;
    }
    const candidates = addMap.get(remKeys[p]);
    if (!candidates) {
      p++;
      continue;
    }
    let bestQ = -1;
    let bestLen = 0;
    let bestDist = Infinity;

    for (const q of candidates.slice(0, 64)) {
      if (usedAdd[q]) continue;
      let len = 0;
      while (
        p + len < removedIndices.length &&
        q + len < addedIndices.length &&
        !usedRem[p + len] &&
        !usedAdd[q + len] &&
        remKeys[p + len] === addKeys[q + len] &&
        (len === 0 || (follows(remNums, p + len) && follows(addNums, q + len)))
      ) {
        len++;
      }
      const dist = Math.abs(rows[removedIndices[p]].id - rows[addedIndices[q]].id);
      if (len > bestLen || (len === bestLen && dist < bestDist)) {
        bestQ = q;
        bestLen = len;
        bestDist = dist;
      }
    }

    if (bestLen > 0) {
      let chars = 0;
      for (let t = 0; t < bestLen; t++) chars += remKeys[p + t].length;
      if (bestLen >= 3 || (bestLen === 2 && chars >= 20)) {
        recordMove(p, p + bestLen, bestQ, bestQ + bestLen, 1);
        p += bestLen;
        continue;
      }
    }
    p++;
  }

  // Pass 2: moved-and-edited blocks (contiguous unused blocks of >= 2 lines or long prose >= 40 chars)
  const buildBlocks = (nums: number[], keys: string[], used: Uint8Array): Array<[number, number]> => {
    const out: Array<[number, number]> = [];
    let i = 0;
    while (i < nums.length) {
      if (used[i] || !keys[i]) {
        i++;
        continue;
      }
      const start = i;
      i++;
      while (i < nums.length && !used[i] && nums[i] === nums[i - 1] + 1) i++;
      let end = i;
      while (end > start && !keys[end - 1]) end--;
      if (end > start) out.push([start, end]);
    }
    return out;
  };

  const rBlocks = buildBlocks(remNums, remKeys, usedRem);
  const aBlocks = buildBlocks(addNums, addKeys, usedAdd);
  if (rBlocks.length * aBlocks.length <= 2500) {
    const aMeta = aBlocks.map(([s, e]) => {
      const joined = addKeys.slice(s, e).join("\n");
      return { s, e, text: joined, bg: bigrams(joined) };
    });
    const takenA = new Set<number>();

    for (const [rs, re] of rBlocks) {
      const rText = remKeys.slice(rs, re).join("\n");
      if (re - rs < 2 && rText.length < 40) continue;
      const rBg = bigrams(rText);
      let bestIdx = -1;
      let bestSim = 0;
      for (let ai = 0; ai < aMeta.length; ai++) {
        if (takenA.has(ai)) continue;
        const am = aMeta[ai];
        if (am.e - am.s < 2 && am.text.length < 40) continue;
        const sim = bigramSimilarity(rBg, am.bg, rText.length, am.text.length);
        if (sim >= 0.72 && sim > bestSim) {
          bestSim = sim;
          bestIdx = ai;
        }
      }
      if (bestIdx !== -1) {
        takenA.add(bestIdx);
        recordMove(rs, re, aMeta[bestIdx].s, aMeta[bestIdx].e, bestSim);
      }
    }
  }

  return moves;
}

export function compareTexts(
  leftText: string,
  rightText: string,
  options: DiffOptions = DEFAULT_DIFF_OPTIONS
): DiffResult {
  const leftSide = splitLines(leftText);
  const rightSide = splitLines(rightText);

  const leftKeys = leftSide.lines.map((l) => lineKey(l, options));
  const rightKeys = rightSide.lines.map((r) => lineKey(r, options));

  const runs = alignSequences(leftKeys, rightKeys, (i, j) => {
    const key = leftKeys[i];
    const exact = leftSide.lines[i] === rightSide.lines[j];
    if (!key) return exact ? 0.1 : 0.099;
    return exact ? 1 + Math.log(1 + key.length) : 1 - 1 / (2 + key.length);
  });

  // Group into equal and change regions
  type Region =
    | { type: "equal"; aStart: number; aEnd: number; bStart: number; bEnd: number }
    | { type: "change"; aStart: number; aEnd: number; bStart: number; bEnd: number };

  const regions: Region[] = [];
  let k = 0;
  while (k < runs.length) {
    const run = runs[k];
    if (run.op === "equal") {
      regions.push({ type: "equal", aStart: run.aStart, aEnd: run.aEnd, bStart: run.bStart, bEnd: run.bEnd });
      k++;
      continue;
    }
    let aStart = run.aStart;
    let aEnd = run.aEnd;
    let bStart = run.bStart;
    let bEnd = run.bEnd;
    k++;
    while (k < runs.length && runs[k].op !== "equal") {
      aStart = Math.min(aStart, runs[k].aStart);
      aEnd = Math.max(aEnd, runs[k].aEnd);
      bStart = Math.min(bStart, runs[k].bStart);
      bEnd = Math.max(bEnd, runs[k].bEnd);
      k++;
    }
    regions.push({ type: "change", aStart, aEnd, bStart, bEnd });
  }

  const rows: DiffRow[] = [];

  const appendPair = (i: number, j: number) => {
    const l = leftSide.lines[i];
    const r = rightSide.lines[j];
    const out = inlineDiff(l, r, options);
    const changed = out.hasVisibleChange || leftKeys[i] !== rightKeys[j];
    rows.push({
      id: rows.length,
      kind: changed ? "modified" : "unchanged",
      left: { number: i + 1, text: l, segments: out.left },
      right: { number: j + 1, text: r, segments: out.right },
      moveId: null,
      hasIgnoredDifferences: out.hasIgnoredDifferences || (!changed && l !== r),
    });
  };

  const appendRemoved = (i: number) => {
    const l = leftSide.lines[i];
    rows.push({
      id: rows.length,
      kind: "removed",
      left: { number: i + 1, text: l, segments: [{ text: l, changed: true }] },
      right: null,
      moveId: null,
      hasIgnoredDifferences: false,
    });
  };

  const appendAdded = (j: number) => {
    const r = rightSide.lines[j];
    rows.push({
      id: rows.length,
      kind: "added",
      left: null,
      right: { number: j + 1, text: r, segments: [{ text: r, changed: true }] },
      moveId: null,
      hasIgnoredDifferences: false,
    });
  };

  for (const reg of regions) {
    if (reg.type === "equal") {
      const len = reg.aEnd - reg.aStart;
      for (let d = 0; d < len; d++) appendPair(reg.aStart + d, reg.bStart + d);
    } else if (reg.aStart === reg.aEnd) {
      for (let j = reg.bStart; j < reg.bEnd; j++) appendAdded(j);
    } else if (reg.bStart === reg.bEnd) {
      for (let i = reg.aStart; i < reg.aEnd; i++) appendRemoved(i);
    } else {
      const remSlice = leftKeys.slice(reg.aStart, reg.aEnd);
      const addSlice = rightKeys.slice(reg.bStart, reg.bEnd);
      const pairs = pairLines(remSlice, addSlice);
      let i = reg.aStart;
      let j = reg.bStart;
      for (const [pi, pj] of pairs) {
        const li = reg.aStart + pi;
        const rj = reg.bStart + pj;
        while (i < li) appendRemoved(i++);
        while (j < rj) appendAdded(j++);
        appendPair(li, rj);
        i = li + 1;
        j = rj + 1;
      }
      while (i < reg.aEnd) appendRemoved(i++);
      while (j < reg.bEnd) appendAdded(j++);
    }
  }

  const moves = options.detectMoves ? detectMoves(rows, leftKeys, rightKeys, options) : [];

  // Build hunks
  const hunks: DiffHunk[] = [];
  let rIdx = 0;
  while (rIdx < rows.length) {
    if (rows[rIdx].kind === "unchanged") {
      rIdx++;
      continue;
    }
    const startRow = rIdx;
    while (rIdx < rows.length && rows[rIdx].kind !== "unchanged") rIdx++;
    hunks.push({ id: hunks.length, startRow, endRow: rIdx });
  }

  // Stats
  let unchangedLines = 0;
  let modifiedLines = 0;
  let removedLines = 0;
  let addedLines = 0;
  let movedLines = 0;
  let removedWords = 0;
  let addedWords = 0;
  let sharedChars = 0;

  for (const row of rows) {
    if (row.kind === "unchanged") {
      unchangedLines++;
      sharedChars += row.left?.text.length ?? 0;
    } else if (row.kind === "modified") {
      modifiedLines++;
      for (const seg of row.left?.segments ?? []) {
        if (seg.changed) removedWords += countWords(seg.text);
        else sharedChars += seg.text.length;
      }
      for (const seg of row.right?.segments ?? []) {
        if (seg.changed) addedWords += countWords(seg.text);
      }
    } else if (row.kind === "removed") {
      if (row.moveId !== null) {
        movedLines++;
        for (const seg of row.left?.segments ?? []) {
          if (!seg.changed) sharedChars += seg.text.length;
        }
      } else {
        removedLines++;
        removedWords += countWords(row.left?.text ?? "");
      }
    } else if (row.kind === "added") {
      if (row.moveId === null) {
        addedLines++;
        addedWords += countWords(row.right?.text ?? "");
      }
    }
  }

  const leftChars = leftSide.lines.reduce((s, l) => s + l.length, 0);
  const rightChars = rightSide.lines.reduce((s, l) => s + l.length, 0);
  const totalChars = leftChars + rightChars;
  let similarity =
    totalChars === 0
      ? hunks.length > 0
        ? 0
        : 1
      : Math.min(1, (2 * sharedChars) / totalChars);
  if (hunks.length > 0 && similarity === 1) similarity = 0.9999;

  return {
    rows,
    hunks,
    moves,
    stats: {
      leftLineCount: leftSide.lines.length,
      rightLineCount: rightSide.lines.length,
      leftWordCount: countWords(leftText),
      rightWordCount: countWords(rightText),
      unchangedLines,
      modifiedLines,
      removedLines,
      addedLines,
      movedLines,
      removedWords,
      addedWords,
      similarity,
      changeCount: hunks.length,
    },
  };
}

export function applyTextTransform(text: string, transform: TextTransform): string {
  if (!text) return text;
  const { lines, hasTrailingNewline } = splitLines(text);
  const tail = hasTrailingNewline ? "\n" : "";

  switch (transform) {
    case "lowercase":
      return text.toLowerCase();
    case "sort":
      return [...lines].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).join("\n") + tail;
    case "join":
      return lines.filter((l) => l.trim().length > 0).join(" ");
    case "trim":
      return lines.map((l) => l.trim()).join("\n") + tail;
  }
}

export function formatUnifiedPatch(
  result: DiffResult,
  leftName = "Original",
  rightName = "Changed",
  contextLines = 3
): string {
  if (result.hunks.length === 0) {
    return `--- ${leftName}\n+++ ${rightName}\n(No differences)\n`;
  }

  const out: string[] = [`--- ${leftName}`, `+++ ${rightName}`];

  // Merge hunks whose context windows overlap
  const groups: Array<{ start: number; end: number }> = [];
  for (const hunk of result.hunks) {
    const start = Math.max(0, hunk.startRow - contextLines);
    const end = Math.min(result.rows.length, hunk.endRow + contextLines);
    const prev = groups[groups.length - 1];
    if (prev && start <= prev.end) {
      prev.end = end;
    } else {
      groups.push({ start, end });
    }
  }

  for (const g of groups) {
    const lines: string[] = [];
    let leftStart = 0;
    let leftCount = 0;
    let rightStart = 0;
    let rightCount = 0;

    for (let idx = g.start; idx < g.end; idx++) {
      const row = result.rows[idx];
      if (row.kind === "unchanged") {
        if (leftStart === 0 && row.left) leftStart = row.left.number;
        if (rightStart === 0 && row.right) rightStart = row.right.number;
        leftCount++;
        rightCount++;
        lines.push(` ${row.left?.text ?? ""}`);
      } else if (row.kind === "removed") {
        if (leftStart === 0 && row.left) leftStart = row.left.number;
        leftCount++;
        lines.push(`-${row.left?.text ?? ""}`);
      } else if (row.kind === "added") {
        if (rightStart === 0 && row.right) rightStart = row.right.number;
        rightCount++;
        lines.push(`+${row.right?.text ?? ""}`);
      } else if (row.kind === "modified") {
        if (leftStart === 0 && row.left) leftStart = row.left.number;
        if (rightStart === 0 && row.right) rightStart = row.right.number;
        leftCount++;
        rightCount++;
        lines.push(`-${row.left?.text ?? ""}`);
        lines.push(`+${row.right?.text ?? ""}`);
      }
    }

    out.push(`@@ -${leftStart},${leftCount} +${rightStart},${rightCount} @@`);
    out.push(...lines);
  }

  return out.join("\n") + "\n";
}
