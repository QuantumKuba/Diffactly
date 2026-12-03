import type { ReactNode } from "react";
import type { DiffOptions, DiffRow, DiffSegment } from "../engine/diffEngine";

export type ViewMode = "edit" | "split" | "unified";

export const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB client safety limit
export const ACCEPTED_TEXT_FILES =
  ".txt,.md,.ts,.tsx,.js,.jsx,.json,.yml,.yaml,.py,.swift,.rs,.go,.css,.html,.tex,.csv,.xml,.toml,.env,.sh,.c,.cpp,.h,.java,.kt,.rb,.sql,.log,.patch,.diff";

export interface DisplayChunk {
  type: "row" | "collapsed";
  row?: DiffRow;
  hiddenRows?: DiffRow[];
  id: string;
}

export interface DiffDraft {
  sampleId: string;
  leftText: string;
  rightText: string;
  leftName: string;
  rightName: string;
  options?: DiffOptions;
  collapseUnchanged?: boolean;
}

const DRAFT_STORAGE_KEY = "diffactly-web-draft";

export function saveDiffDraft(draft: DiffDraft): void {
  try {
    window.sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function loadDiffDraft(): DiffDraft | null {
  try {
    const raw = window.sessionStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DiffDraft>;
    if (
      typeof parsed.leftText !== "string" ||
      typeof parsed.rightText !== "string" ||
      typeof parsed.leftName !== "string" ||
      typeof parsed.rightName !== "string"
    ) {
      return null;
    }
    return {
      sampleId: typeof parsed.sampleId === "string" ? parsed.sampleId : "custom",
      leftText: parsed.leftText,
      rightText: parsed.rightText,
      leftName: parsed.leftName,
      rightName: parsed.rightName,
      options: parsed.options,
      collapseUnchanged:
        typeof parsed.collapseUnchanged === "boolean" ? parsed.collapseUnchanged : undefined,
    };
  } catch {
    return null;
  }
}

export async function readLocalTextFile(
  file: File
): Promise<{ ok: true; text: string; name: string } | { ok: false; error: string }> {
  if (file.size > MAX_FILE_BYTES) {
    return {
      ok: false,
      error: `"${file.name}" is ${(file.size / (1024 * 1024)).toFixed(1)} MB (above the 5 MB browser cap). Open large files with zero lag in Diffactly Desktop.`,
    };
  }
  try {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer.slice(0, 4096));
    if (bytes.includes(0)) {
      return {
        ok: false,
        error: `"${file.name}" appears to be a binary file. Diffactly compares UTF-8 plain text, code, and markup.`,
      };
    }
    const text = new TextDecoder("utf-8").decode(buffer);
    return { ok: true, text, name: file.name };
  } catch {
    return {
      ok: false,
      error: `Could not read "${file.name}". Please check file permissions and try again.`,
    };
  }
}

export function buildDisplayChunks(
  rows: DiffRow[],
  collapseUnchanged: boolean,
  expandedGroups: Set<string>,
  findQuery: string
): DisplayChunk[] {
  if (!collapseUnchanged || rows.length < 14 || findQuery.trim().length > 0) {
    return rows.map((row) => ({ type: "row", row, id: `r-${row.id}` }));
  }

  const context = 2;
  const chunks: DisplayChunk[] = [];
  let i = 0;
  while (i < rows.length) {
    if (rows[i].kind !== "unchanged") {
      chunks.push({ type: "row", row: rows[i], id: `r-${rows[i].id}` });
      i++;
      continue;
    }
    const start = i;
    while (i < rows.length && rows[i].kind === "unchanged") i++;
    const end = i;
    const runLen = end - start;
    const trimStart = start === 0 ? 0 : context;
    const trimEnd = end === rows.length ? 0 : context;
    const collapsibleCount = runLen - trimStart - trimEnd;

    if (collapsibleCount >= 4) {
      for (let k = start; k < start + trimStart; k++) {
        chunks.push({ type: "row", row: rows[k], id: `r-${rows[k].id}` });
      }
      const groupId = `c-${start}-${end}`;
      if (expandedGroups.has(groupId)) {
        for (let k = start + trimStart; k < end - trimEnd; k++) {
          chunks.push({ type: "row", row: rows[k], id: `r-${rows[k].id}` });
        }
      } else {
        chunks.push({
          type: "collapsed",
          hiddenRows: rows.slice(start + trimStart, end - trimEnd),
          id: groupId,
        });
      }
      for (let k = end - trimEnd; k < end; k++) {
        chunks.push({ type: "row", row: rows[k], id: `r-${rows[k].id}` });
      }
    } else {
      for (let k = start; k < end; k++) {
        chunks.push({ type: "row", row: rows[k], id: `r-${rows[k].id}` });
      }
    }
  }
  return chunks;
}

export function renderSegmentsWithSearch(
  segments: DiffSegment[],
  side: "left" | "right",
  isMoved: boolean,
  query: string
): ReactNode {
  const highlightClass = isMoved
    ? "bg-[var(--word-moved)] rounded-[2px]"
    : side === "left"
      ? "bg-[var(--word-removed)] rounded-[2px]"
      : "bg-[var(--word-added)] rounded-[2px]";

  const q = query.trim().toLowerCase();

  return segments.map((seg, idx) => {
    const base = seg.text;
    if (base.length === 0) return <span key={idx}>{"\u00A0"}</span>;
    if (!q || !base.toLowerCase().includes(q)) {
      return seg.changed ? (
        <mark key={idx} className={`${highlightClass} px-[1px] text-inherit`}>
          {base}
        </mark>
      ) : (
        <span key={idx}>{base}</span>
      );
    }

    const parts: ReactNode[] = [];
    const lower = base.toLowerCase();
    let cursor = 0;
    let partIdx = 0;
    while (cursor < base.length) {
      const hit = lower.indexOf(q, cursor);
      if (hit === -1) {
        parts.push(<span key={partIdx++}>{base.slice(cursor)}</span>);
        break;
      }
      if (hit > cursor) {
        parts.push(<span key={partIdx++}>{base.slice(cursor, hit)}</span>);
      }
      parts.push(
        <mark
          key={partIdx++}
          className="rounded-[2px] bg-[var(--search-hit-active)] text-inherit"
        >
          {base.slice(hit, hit + q.length)}
        </mark>
      );
      cursor = hit + q.length;
    }

    return seg.changed ? (
      <span key={idx} className={`${highlightClass} px-[1px]`}>
        {parts}
      </span>
    ) : (
      <span key={idx}>{parts}</span>
    );
  });
}

/** Smooth scrolling unless the visitor asked for reduced motion. */
export const scrollBehavior = (): ScrollBehavior =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
