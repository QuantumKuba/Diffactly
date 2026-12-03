import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowDown,
  ArrowUp,
  ArrowsLeftRight,
  ArrowsOutSimple,
  ChartBar,
  Check,
  Columns,
  Copy,
  DownloadSimple,
  FadersHorizontal,
  FileArrowUp,
  FloppyDisk,
  Lightning,
  LockSimple,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Rows,
  SidebarSimple,
  Sparkle,
  Trash,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import {
  applyTextTransform,
  compareTexts,
  DEFAULT_DIFF_OPTIONS,
  formatUnifiedPatch,
  splitLines,
  countWords,
  type DiffLevel,
  type DiffOptions,
  type TextTransform,
} from "../engine/diffEngine";
import { SAMPLES } from "../data/samples";
import type { ProFeatureDetail } from "../data/catalog";
import {
  ACCEPTED_TEXT_FILES,
  buildDisplayChunks,
  loadDiffDraft,
  readLocalTextFile,
  renderSegmentsWithSearch,
  saveDiffDraft,
  scrollBehavior,
} from "../lib/diffView";
import { useModalDialog } from "../hooks/useModalDialog";

export type DiffOutputView = "split" | "unified";

interface DiffCheckerSurfaceProps {
  /** "embedded" renders inside the marketing page card; "standalone" fills the /diff subsite */
  variant: "embedded" | "standalone";
  onOpenPro: (feature: ProFeatureDetail["id"]) => void;
  onOpenStandalone?: () => void;
}

function isNarrowViewport(): boolean {
  return typeof window !== "undefined" && window.innerWidth < 768;
}

interface LineNumberedEditorProps {
  side: "left" | "right";
  label: string;
  fileName: string;
  value: string;
  placeholder: string;
  isEditingTitle: boolean;
  isDragging: boolean;
  minHeightClass: string;
  onStartEditTitle: () => void;
  onChangeTitle: (name: string) => void;
  onEndEditTitle: () => void;
  onChangeValue: (val: string) => void;
  onPickFile: () => void;
  onClear: () => void;
  onDragOver: (e: DragEvent<HTMLDivElement>) => void;
  onDragLeave: () => void;
  onDrop: (e: DragEvent<HTMLDivElement>) => void;
}

function LineNumberedEditor({
  side,
  label,
  fileName,
  value,
  placeholder,
  isEditingTitle,
  isDragging,
  minHeightClass,
  onStartEditTitle,
  onChangeTitle,
  onEndEditTitle,
  onChangeValue,
  onPickFile,
  onClear,
  onDragOver,
  onDragLeave,
  onDrop,
}: LineNumberedEditorProps) {
  const gutterRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const lineCount = useMemo(() => {
    if (!value) return 1;
    return Math.max(1, splitLines(value).lines.length + (value.endsWith("\n") ? 1 : 0));
  }, [value]);

  const wordCount = useMemo(() => countWords(value), [value]);

  const lineNumbers = useMemo(() => {
    const count = Math.max(lineCount, 10);
    return Array.from({ length: count }, (_, i) => i + 1);
  }, [lineCount]);

  const syncScroll = () => {
    if (gutterRef.current && textareaRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  return (
    <div
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={`relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border transition-colors ${
        isDragging
          ? "border-[var(--accent)] bg-[var(--accent-soft)]"
          : "border-[var(--rule-strong)] bg-[var(--surface)] focus-within:border-[var(--accent)]"
      }`}
    >
      {/* Classic Diffchecker Pane Header */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--rule)] bg-[var(--surface-subtle)] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-xs font-semibold text-[var(--ink)]">{label}</span>
          {isEditingTitle ? (
            <input
              autoFocus
              type="text"
              value={fileName}
              onChange={(e) => onChangeTitle(e.target.value)}
              onBlur={onEndEditTitle}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === "Escape") onEndEditTitle();
              }}
              className="w-36 rounded border border-[var(--accent)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[11.5px] text-[var(--ink)]"
            />
          ) : (
            <button
              type="button"
              onClick={onStartEditTitle}
              title="Click to rename"
              className="truncate rounded px-1.5 py-0.5 font-mono text-[11px] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
            >
              {fileName}
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span className="hidden text-[11px] tabular-nums text-[var(--ink-tertiary)] sm:inline">
            {value ? `${lineCount}L · ${wordCount}w` : "0L"}
          </span>
          <button
            type="button"
            onClick={onPickFile}
            title={`Open local file into ${label}`}
            className="pressable inline-flex min-h-[28px] items-center gap-1 rounded-md border border-[var(--rule)] bg-[var(--surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
          >
            <FileArrowUp size={13} />
            <span>Open file</span>
          </button>
          {value.length > 0 && (
            <button
              type="button"
              onClick={onClear}
              aria-label={`Clear ${label}`}
              title={`Clear ${label}`}
              className="pressable inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--ink-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--diff-removed)]"
            >
              <Trash size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Editor Body with Line Number Gutter */}
      <div className={`relative flex flex-1 overflow-hidden ${minHeightClass}`}>
        <div
          ref={gutterRef}
          aria-hidden="true"
          className="w-10 shrink-0 select-none overflow-hidden border-r border-[var(--rule)] bg-[var(--surface-subtle)]/50 py-3 pr-2 text-right font-mono text-[11.5px] leading-[25.6px] tabular-nums text-[var(--ink-tertiary)] md:leading-[20px]"
        >
          {lineNumbers.map((n) => (
            <div key={n}>{n}</div>
          ))}
        </div>

        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => onChangeValue(e.target.value)}
          onScroll={syncScroll}
          spellCheck={false}
          aria-label={label}
          placeholder={placeholder}
          className="diff-scroll w-full flex-1 resize-none bg-transparent px-3 py-3 font-mono text-[16px] leading-[25.6px] text-[var(--ink)] placeholder:text-[var(--ink-tertiary)] outline-none md:text-[12.5px] md:leading-[20px]"
        />

        {isDragging && (
          <div className="pointer-events-none absolute inset-2 flex items-center justify-center rounded-lg border-2 border-dashed border-[var(--accent)] bg-[var(--surface)]/92 text-xs font-medium text-[var(--accent)]">
            Drop file into {side === "left" ? "Original text" : "Changed text"}
          </div>
        )}
      </div>
    </div>
  );
}

export function DiffCheckerSurface({
  variant,
  onOpenPro,
  onOpenStandalone,
}: DiffCheckerSurfaceProps) {
  const isStandalone = variant === "standalone";

  const [initial] = useState(() => {
    if (isStandalone) {
      // Iconic Diffchecker default: clean dual-pane Original / Changed ready for immediate paste
      return {
        sampleId: "blank",
        leftText: "",
        rightText: "",
        leftName: "original.txt",
        rightName: "changed.txt",
        options: DEFAULT_DIFF_OPTIONS,
        collapseUnchanged: false,
        startCompared: false,
      };
    }
    const sample = SAMPLES[0];
    return {
      sampleId: sample.id,
      leftText: sample.left,
      rightText: sample.right,
      leftName: sample.leftName,
      rightName: sample.rightName,
      options: DEFAULT_DIFF_OPTIONS,
      collapseUnchanged: false,
      startCompared: true,
    };
  });

  const [activeSampleId, setActiveSampleId] = useState<string>(initial.sampleId);
  const [leftText, setLeftText] = useState<string>(initial.leftText);
  const [rightText, setRightText] = useState<string>(initial.rightText);
  const [leftName, setLeftName] = useState<string>(initial.leftName);
  const [rightName, setRightName] = useState<string>(initial.rightName);
  const [editingTitle, setEditingTitle] = useState<"left" | "right" | null>(null);

  // Snapshot that powers the Diff Result panel (updates live when realTimeDiff is ON, or on "Find difference" click)
  const [realTimeDiff, setRealTimeDiff] = useState<boolean>(!isStandalone);
  const [hasCompared, setHasCompared] = useState<boolean>(initial.startCompared);
  const [comparedLeft, setComparedLeft] = useState<string>(initial.leftText);
  const [comparedRight, setComparedRight] = useState<string>(initial.rightText);

  const [outputView, setOutputView] = useState<DiffOutputView>("split");
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
  const [mobileToolsOpen, setMobileToolsOpen] = useState<boolean>(false);
  const [mobileEditPane, setMobileEditPane] = useState<"left" | "right">("left");

  const [options, setOptions] = useState<DiffOptions>(() => initial.options ?? DEFAULT_DIFF_OPTIONS);
  const [collapseUnchanged, setCollapseUnchanged] = useState<boolean>(
    () => initial.collapseUnchanged ?? false
  );
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set());
  const draftHydratedRef = useRef(false);

  // Hydrate client viewport defaults and any sessionStorage draft after SSR mount
  useEffect(() => {
    if (isNarrowViewport()) {
      setOutputView("unified");
    }
    const saved = loadDiffDraft();
    if (saved) {
      setActiveSampleId(saved.sampleId);
      setLeftText(saved.leftText);
      setRightText(saved.rightText);
      setLeftName(saved.leftName);
      setRightName(saved.rightName);
      setOptions(saved.options ?? DEFAULT_DIFF_OPTIONS);
      setCollapseUnchanged(saved.collapseUnchanged ?? false);
      const hasText = saved.leftText.length > 0 || saved.rightText.length > 0;
      setComparedLeft(saved.leftText);
      setComparedRight(saved.rightText);
      setHasCompared(hasText);
    }
    draftHydratedRef.current = true;
  }, []);

  const [findOpen, setFindOpen] = useState<boolean>(false);
  const [findQuery, setFindQuery] = useState<string>("");
  const [activeHunkIndex, setActiveHunkIndex] = useState<number>(-1);
  const [copiedPatch, setCopiedPatch] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [dragSide, setDragSide] = useState<"left" | "right" | null>(null);

  const diffResultRef = useRef<HTMLDivElement>(null);
  const editorsRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const leftFileInputRef = useRef<HTMLInputElement>(null);
  const rightFileInputRef = useRef<HTMLInputElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const closeMobileTools = useCallback(() => setMobileToolsOpen(false), []);
  const { dialogRef: mobileToolsRef, closeButtonRef: mobileToolsCloseRef } = useModalDialog(
    mobileToolsOpen,
    closeMobileTools
  );

  // Sync draft to sessionStorage so navigating between / and /diff preserves user's comparison
  useEffect(() => {
    if (!draftHydratedRef.current) return;
    saveDiffDraft({
      sampleId: activeSampleId,
      leftText,
      rightText,
      leftName,
      rightName,
      options,
      collapseUnchanged,
    });
  }, [activeSampleId, leftText, rightText, leftName, rightName, options, collapseUnchanged]);

  // Keep compared text synced automatically when Real-time diff is ON
  useEffect(() => {
    if (realTimeDiff && (leftText.length > 0 || rightText.length > 0)) {
      setComparedLeft(leftText);
      setComparedRight(rightText);
      setHasCompared(true);
    }
  }, [realTimeDiff, leftText, rightText]);

  // Keyboard shortcuts in standalone mode: Cmd/Ctrl+Enter = Find difference, Cmd/Ctrl+F = Find
  useEffect(() => {
    if (!isStandalone) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        setComparedLeft(leftText);
        setComparedRight(rightText);
        setHasCompared(true);
        requestAnimationFrame(() => {
          diffResultRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
        });
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f" && hasCompared) {
        e.preventDefault();
        setFindOpen(true);
        requestAnimationFrame(() => findInputRef.current?.focus());
      } else if (e.key === "Escape") {
        if (mobileToolsOpen) setMobileToolsOpen(false);
        else if (findOpen) {
          setFindOpen(false);
          setFindQuery("");
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isStandalone, leftText, rightText, hasCompared, mobileToolsOpen, findOpen]);

  const effectiveLeft = realTimeDiff ? leftText : comparedLeft;
  const effectiveRight = realTimeDiff ? rightText : comparedRight;

  const diff = useMemo(
    () => compareTexts(effectiveLeft, effectiveRight, options),
    [effectiveLeft, effectiveRight, options]
  );

  const isDirty =
    !realTimeDiff && hasCompared && (leftText !== comparedLeft || rightText !== comparedRight);

  const moveLookup = useMemo(() => {
    const map = new Map<number, { fromStart: number; toStart: number }>();
    for (const m of diff.moves) {
      map.set(m.id, { fromStart: m.fromStart, toStart: m.toStart });
    }
    return map;
  }, [diff.moves]);

  useEffect(() => {
    setExpandedGroups(new Set());
    setActiveHunkIndex(-1);
  }, [effectiveLeft, effectiveRight, collapseUnchanged]);

  const searchMatchRows = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!q) return [];
    const hits: number[] = [];
    for (const row of diff.rows) {
      const l = row.left?.text.toLowerCase() ?? "";
      const r = row.right?.text.toLowerCase() ?? "";
      if (l.includes(q) || r.includes(q)) hits.push(row.id);
    }
    return hits;
  }, [diff.rows, findQuery]);

  const displayChunks = useMemo(
    () => buildDisplayChunks(diff.rows, collapseUnchanged, expandedGroups, findQuery),
    [diff.rows, collapseUnchanged, expandedGroups, findQuery]
  );

  const runFindDifference = useCallback(() => {
    setErrorMessage(null);
    if (!leftText && !rightText) {
      setErrorMessage("Paste text or open a local file in Original or Changed to compare.");
      return;
    }
    setComparedLeft(leftText);
    setComparedRight(rightText);
    setHasCompared(true);
    requestAnimationFrame(() => {
      diffResultRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
    });
  }, [leftText, rightText]);

  const loadSample = useCallback((sampleId: string) => {
    setErrorMessage(null);
    setMobileToolsOpen(false);
    if (sampleId === "blank") {
      setActiveSampleId("blank");
      setLeftText("");
      setRightText("");
      setComparedLeft("");
      setComparedRight("");
      setLeftName("original.txt");
      setRightName("changed.txt");
      setHasCompared(false);
      return;
    }
    const found = SAMPLES.find((s) => s.id === sampleId);
    if (!found) return;
    setActiveSampleId(found.id);
    setLeftText(found.left);
    setRightText(found.right);
    setComparedLeft(found.left);
    setComparedRight(found.right);
    setLeftName(found.leftName);
    setRightName(found.rightName);
    setHasCompared(true);
  }, []);

  const handleSwap = useCallback(() => {
    setLeftText(rightText);
    setRightText(leftText);
    setLeftName(rightName);
    setRightName(leftName);
    if (hasCompared) {
      setComparedLeft(rightText);
      setComparedRight(leftText);
    }
  }, [leftText, rightText, leftName, rightName, hasCompared]);

  const handleClearBoth = useCallback(() => {
    setErrorMessage(null);
    setActiveSampleId("blank");
    setLeftText("");
    setRightText("");
    setComparedLeft("");
    setComparedRight("");
    setHasCompared(false);
    setFindOpen(false);
    setFindQuery("");
  }, []);

  const handleFile = useCallback(async (file: File, side: "left" | "right") => {
    setErrorMessage(null);
    const result = await readLocalTextFile(file);
    if (!result.ok) {
      setErrorMessage(result.error);
      return;
    }
    setActiveSampleId("custom");
    if (side === "left") {
      setLeftText(result.text);
      setLeftName(result.name);
    } else {
      setRightText(result.text);
      setRightName(result.name);
    }
  }, []);

  const handleDrop = useCallback(
    (side: "left" | "right") => (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDragSide(null);
      const file = e.dataTransfer.files?.[0];
      if (file) void handleFile(file, side);
    },
    [handleFile]
  );

  const handleApplyTransform = useCallback(
    (transform: TextTransform) => {
      const nextL = applyTextTransform(leftText, transform);
      const nextR = applyTextTransform(rightText, transform);
      setLeftText(nextL);
      setRightText(nextR);
      if (hasCompared) {
        setComparedLeft(nextL);
        setComparedRight(nextR);
      }
      setMobileToolsOpen(false);
    },
    [leftText, rightText, hasCompared]
  );

  const jumpToHunk = useCallback(
    (direction: 1 | -1) => {
      if (!hasCompared || diff.hunks.length === 0) return;
      const next =
        activeHunkIndex === -1
          ? direction === 1
            ? 0
            : diff.hunks.length - 1
          : (activeHunkIndex + direction + diff.hunks.length) % diff.hunks.length;
      setActiveHunkIndex(next);
      const rowId = diff.hunks[next].startRow;
      requestAnimationFrame(() => {
        rowRefs.current.get(rowId)?.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
      });
    },
    [hasCompared, diff.hunks, activeHunkIndex]
  );

  const handleCopyPatch = useCallback(async () => {
    const patch = formatUnifiedPatch(diff, leftName, rightName);
    try {
      await navigator.clipboard.writeText(patch);
      setCopiedPatch(true);
      setTimeout(() => setCopiedPatch(false), 1800);
    } catch {
      setErrorMessage("Clipboard access was blocked by the browser. Use Download .patch instead.");
    }
  }, [diff, leftName, rightName]);

  const handleDownloadPatch = useCallback(() => {
    const patch = formatUnifiedPatch(diff, leftName, rightName);
    const blob = new Blob([patch], { type: "text/x-diff;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "diffactly-comparison.patch";
    a.click();
    URL.revokeObjectURL(url);
  }, [diff, leftName, rightName]);

  const activeToolCount =
    Number(options.ignoreWhitespace) +
    Number(options.ignoreCase) +
    Number(options.ignoreQuotes) +
    Number(options.ignoreDashes) +
    Number(collapseUnchanged);

  const leftWords = useMemo(() => countWords(leftText), [leftText]);
  const rightWords = useMemo(() => countWords(rightText), [rightText]);
  const wordDelta = diff.stats.rightWordCount - diff.stats.leftWordCount;
  const similarityPct = Math.round(diff.stats.similarity * 1000) / 10;
  const showDiffResult = hasCompared && (effectiveLeft.length > 0 || effectiveRight.length > 0);

  // Reusable Tools Sidebar body (used both in Desktop Left Sidebar and Android Bottom Sheet)
  const renderSidebarTools = (inMobileSheet: boolean) => (
    <div className={inMobileSheet ? "space-y-5" : "space-y-5 p-3.5"}>
      {/* Diff View (Split / Unified) */}
      <div>
        <div className="mb-2 text-[11px] font-semibold text-[var(--ink-tertiary)]">
          Diff view
        </div>
        <div className="grid grid-cols-2 gap-1 rounded-lg border border-[var(--rule)] bg-[var(--surface-subtle)] p-0.5">
          {(
            [
              { id: "split", label: "Split", icon: Columns },
              { id: "unified", label: "Unified", icon: Rows },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = outputView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setOutputView(item.id)}
                className={`pressable inline-flex items-center justify-center gap-1.5 rounded-md px-2 ${
                  inMobileSheet ? "min-h-[40px] text-sm" : "py-1.5 text-xs"
                } font-medium ${
                  active
                    ? "border border-[var(--rule)] bg-[var(--surface)] text-[var(--ink)] shadow-xs"
                    : "text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                }`}
              >
                <Icon size={14} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Highlight Level (Precision) */}
      <div>
        <div className="mb-2 text-[11px] font-semibold text-[var(--ink-tertiary)]">
          Highlight
        </div>
        <div className="grid grid-cols-3 gap-1 rounded-lg border border-[var(--rule)] bg-[var(--surface-subtle)] p-0.5">
          {(
            [
              ["smart", "Smart"],
              ["word", "Word"],
              ["character", "Char"],
            ] as const
          ).map(([lvl, label]) => {
            const active = options.level === lvl;
            return (
              <button
                key={lvl}
                type="button"
                onClick={() => setOptions((prev) => ({ ...prev, level: lvl as DiffLevel }))}
                className={`pressable rounded-md font-medium ${
                  inMobileSheet ? "min-h-[40px] text-sm" : "py-1.5 text-xs"
                } ${
                  active
                    ? "border border-[var(--rule)] bg-[var(--surface)] text-[var(--ink)] shadow-xs"
                    : "text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Real-time diff switch */}
      <div className="border-t border-[var(--rule)] pt-4">
        <label
          className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2 ${
            inMobileSheet ? "min-h-[44px] text-sm" : "py-1.5 text-xs"
          } font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]`}
        >
          <span className="inline-flex items-center gap-2">
            <Lightning
              size={14}
              weight={realTimeDiff ? "fill" : "regular"}
              className={realTimeDiff ? "text-[var(--accent)]" : "text-[var(--ink-tertiary)]"}
            />
            <span>Real-time diff</span>
          </span>
          <input
            type="checkbox"
            checked={realTimeDiff}
            onChange={(e) => setRealTimeDiff(e.target.checked)}
            className="h-4 w-4 accent-[var(--accent)]"
          />
        </label>
      </div>

      {/* Options checkboxes */}
      <div className="border-t border-[var(--rule)] pt-4">
        <div className="mb-1.5 text-[11px] font-semibold text-[var(--ink-tertiary)]">
          Options
        </div>
        <div className="space-y-0.5">
          {(
            [
              ["ignoreWhitespace", "Ignore whitespace"],
              ["ignoreCase", "Ignore case"],
              ["ignoreQuotes", "Ignore smart quotes"],
              ["ignoreDashes", "Ignore dash styles"],
              ["detectMoves", "Detect moved blocks"],
            ] as const
          ).map(([key, label]) => (
            <label
              key={key}
              className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2 ${
                inMobileSheet ? "min-h-[44px] text-sm" : "py-1.5 text-xs"
              } text-[var(--ink)] hover:bg-[var(--surface-hover)]`}
            >
              <span>{label}</span>
              <input
                type="checkbox"
                checked={options[key]}
                onChange={(e) => setOptions((prev) => ({ ...prev, [key]: e.target.checked }))}
                className="h-4 w-4 accent-[var(--accent)]"
              />
            </label>
          ))}
          <label
            className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2 ${
              inMobileSheet ? "min-h-[44px] text-sm" : "py-1.5 text-xs"
            } text-[var(--ink)] hover:bg-[var(--surface-hover)]`}
          >
            <span>Collapse unchanged</span>
            <input
              type="checkbox"
              checked={collapseUnchanged}
              onChange={(e) => setCollapseUnchanged(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent)]"
            />
          </label>
        </div>
      </div>

      {/* Diffchecker-style 1-click Text Tools */}
      <div className="border-t border-[var(--rule)] pt-4">
        <div className="mb-2 text-[11px] font-semibold text-[var(--ink-tertiary)]">
          Text tools
        </div>
        <div className={inMobileSheet ? "grid grid-cols-2 gap-2" : "space-y-1"}>
          {(
            [
              ["lowercase", "To lowercase"],
              ["sort", "Sort lines"],
              ["join", "Replace line breaks"],
              ["trim", "Trim whitespace"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => handleApplyTransform(id)}
              disabled={!leftText && !rightText}
              className={`pressable w-full rounded-lg border border-[var(--rule)] bg-[var(--surface)] px-2.5 text-left font-medium text-[var(--ink)] hover:border-[var(--rule-strong)] hover:bg-[var(--surface-hover)] disabled:opacity-40 ${
                inMobileSheet ? "min-h-[42px] text-center text-xs" : "py-1.5 text-xs"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Desktop Pro Tools (Sidebar upgrade callouts) */}
      <div className="border-t border-[var(--rule)] pt-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[var(--accent)]">
            Desktop Pro
          </span>
          <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
            $49 ONCE
          </span>
        </div>
        <div className="space-y-1">
          {(
            [
              { id: "ai-rewrite", label: "AI Rewrite & Humanize", icon: Sparkle },
              { id: "insights", label: "Insights & AI Tells", icon: ChartBar },
              { id: "sessions", label: "Save .diffactly Session", icon: FloppyDisk },
              { id: "tabs", label: "Multi-Tab Desktop", icon: Plus },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setMobileToolsOpen(false);
                  onOpenPro(item.id);
                }}
                className={`pressable flex w-full items-center justify-between gap-2 rounded-lg px-2 text-left text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)] ${
                  inMobileSheet ? "min-h-[42px] text-sm" : "py-1.5 text-xs"
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Icon size={14} className="text-[var(--accent)]" />
                  <span>{item.label}</span>
                </span>
                <LockSimple size={11} className="shrink-0 text-[var(--ink-tertiary)]" />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  return (
    <div
      className={
        isStandalone
          ? "flex min-h-0 flex-1 flex-col bg-[var(--canvas)]"
          : "relative"
      }
    >
      {/* Hidden local file pickers */}
      <input
        ref={leftFileInputRef}
        type="file"
        accept={ACCEPTED_TEXT_FILES}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFile(f, "left");
          e.target.value = "";
        }}
      />
      <input
        ref={rightFileInputRef}
        type="file"
        accept={ACCEPTED_TEXT_FILES}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFile(f, "right");
          e.target.value = "";
        }}
      />

      {/* Embedded Sample Strip above the frame (Landing page only) */}
      {!isStandalone && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs text-[var(--ink-tertiary)]">
              Try sample:
            </span>
            {SAMPLES.map((s) => {
              const active = activeSampleId === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => loadSample(s.id)}
                  className={`pressable rounded-lg border px-2.5 py-1 text-xs font-medium ${
                    active
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "border-[var(--rule)] bg-[var(--surface)] text-[var(--ink-secondary)] hover:border-[var(--rule-strong)] hover:text-[var(--ink)]"
                  }`}
                >
                  {s.label}
                </button>
              );
            })}
            <button
              type="button"
              aria-pressed={activeSampleId === "blank"}
              onClick={() => loadSample("blank")}
              className={`pressable rounded-lg border px-2.5 py-1 text-xs font-medium ${
                activeSampleId === "blank"
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "border-[var(--rule)] bg-[var(--surface)] text-[var(--ink-secondary)] hover:border-[var(--rule-strong)] hover:text-[var(--ink)]"
              }`}
            >
              Blank compare
            </button>
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden items-center gap-1.5 text-[11px] text-[var(--ink-tertiary)] sm:inline-flex">
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--diff-added)]" />
              <span>100% local in browser · 0 bytes uploaded</span>
            </span>
            {onOpenStandalone && (
              <a
                href="/diff"
                onClick={(e) => {
                  e.preventDefault();
                  onOpenStandalone();
                }}
                className="pressable inline-flex items-center gap-1.5 rounded-lg border border-[var(--rule-strong)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--ink)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                <ArrowsOutSimple size={13} />
                <span>Full-screen /diff</span>
              </a>
            )}
          </div>
        </div>
      )}

      {/* Main Diffchecker Window Frame (Left Tools Sidebar + Main Dual-Pane Column) */}
      <div
        className={
          isStandalone
            ? "flex min-h-0 flex-1 overflow-hidden"
            : "flex overflow-hidden rounded-2xl border border-[var(--rule-strong)] bg-[var(--canvas)]"
        }
        style={!isStandalone ? { boxShadow: "var(--shadow-workbench)" } : undefined}
      >
        {/* Left Sidebar (Desktop lg+) — signature Diffchecker control rail */}
        {sidebarOpen && (
          <aside
            aria-label="Diff options and tools"
            className="diff-scroll hidden w-[232px] shrink-0 overflow-y-auto border-r border-[var(--rule)] bg-[var(--surface)] lg:block"
          >
            {renderSidebarTools(false)}
          </aside>
        )}

        {/* Right Main Column: Top Bar + Diff Output + Dual Original/Changed Editors + Find Difference CTA */}
        <div className="diff-scroll flex min-w-0 flex-1 flex-col overflow-y-auto">
          {/* Compact Top Action Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rule)] bg-[var(--surface)] px-3 py-2 sm:px-4">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSidebarOpen((v) => !v)}
                title={sidebarOpen ? "Hide tools sidebar" : "Show tools sidebar"}
                className="pressable tap-target hidden h-8 items-center gap-1.5 rounded-lg border border-[var(--rule)] bg-[var(--surface-subtle)] px-2.5 text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] lg:inline-flex"
              >
                <SidebarSimple size={15} />
                <span>{sidebarOpen ? "Hide tools" : "Tools"}</span>
              </button>

              {/* Mobile & Tablet Tools Trigger */}
              <button
                type="button"
                onClick={() => setMobileToolsOpen(true)}
                className="pressable tap-target inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--rule-strong)] bg-[var(--surface-subtle)] px-2.5 text-xs font-medium text-[var(--ink)] lg:hidden"
              >
                <FadersHorizontal size={15} />
                <span>Tools</span>
                {activeToolCount > 0 && (
                  <span className="rounded-full bg-[var(--accent-fill)] px-1.5 text-[11px] text-white">
                    {activeToolCount}
                  </span>
                )}
              </button>

              {/* Standalone quick sample pills */}
              {isStandalone && (
                <div className="hidden items-center gap-1 md:flex">
                  <span className="mx-1 text-xs text-[var(--ink-tertiary)]">
                    Samples:
                  </span>
                  {SAMPLES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      aria-pressed={activeSampleId === s.id}
                      onClick={() => loadSample(s.id)}
                      className={`pressable rounded-md px-2 py-1 text-xs font-medium ${
                        activeSampleId === s.id
                          ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                          : "text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {showDiffResult && (
                <>
                  <div className="inline-flex overflow-hidden rounded-lg border border-[var(--rule)] bg-[var(--surface)]">
                    <button
                      type="button"
                      disabled={diff.hunks.length === 0}
                      onClick={() => jumpToHunk(-1)}
                      title="Previous change"
                      aria-label="Previous change"
                      className="pressable tap-target inline-flex min-h-6 min-w-6 items-center justify-center px-2 py-1.5 text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)] disabled:opacity-35"
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      type="button"
                      disabled={diff.hunks.length === 0}
                      onClick={() => jumpToHunk(1)}
                      title="Next change"
                      aria-label="Next change"
                      className="pressable tap-target inline-flex min-h-6 min-w-6 items-center justify-center border-l border-[var(--rule)] px-2 py-1.5 text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)] disabled:opacity-35"
                    >
                      <ArrowDown size={13} />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setFindOpen((v) => !v);
                      setTimeout(() => findInputRef.current?.focus(), 30);
                    }}
                    title="Find in diff"
                    aria-label="Find in diff"
                    aria-pressed={findOpen}
                    className={`pressable tap-target inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                      findOpen
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "border-[var(--rule)] bg-[var(--surface)] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
                    }`}
                  >
                    <MagnifyingGlass size={13} />
                    <span className="hidden sm:inline">Find</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCopyPatch}
                    title="Copy unified patch"
                    aria-label="Copy patch"
                    className="pressable tap-target inline-flex items-center gap-1 rounded-lg border border-[var(--rule)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
                  >
                    {copiedPatch ? (
                      <Check size={13} className="text-[var(--diff-added-text)]" />
                    ) : (
                      <Copy size={13} />
                    )}
                    <span className="hidden sm:inline" aria-hidden="true">
                      {copiedPatch ? "Copied" : "Copy patch"}
                    </span>
                  </button>
                  <span role="status" aria-live="polite" className="sr-only">
                    {copiedPatch ? "Copied" : ""}
                  </span>

                  <button
                    type="button"
                    onClick={handleDownloadPatch}
                    title="Download .patch file"
                    aria-label="Download .patch file"
                    className="pressable tap-target inline-flex min-h-6 min-w-6 items-center justify-center rounded-lg border border-[var(--rule)] bg-[var(--surface)] p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
                  >
                    <DownloadSimple size={14} />
                  </button>
                </>
              )}

              {(leftText || rightText) && (
                <button
                  type="button"
                  onClick={handleClearBoth}
                  className="pressable tap-target inline-flex items-center gap-1 rounded-lg border border-[var(--rule)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--ink-secondary)] hover:border-[var(--diff-removed)]/40 hover:text-[var(--diff-removed)]"
                >
                  <Trash size={13} />
                  <span>Clear</span>
                </button>
              )}
            </div>
          </div>

          {/* Inline Error Alert */}
          {errorMessage && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 border-b border-[var(--rule)] bg-[var(--line-removed)] px-4 py-2 text-xs text-[var(--diff-removed)]">
              <div className="flex items-center gap-2">
                <WarningCircle size={15} weight="bold" className="shrink-0" />
                <span>{errorMessage}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                aria-label="Dismiss error"
                className="inline-flex min-h-6 min-w-6 items-center justify-center rounded p-1 hover:bg-[var(--surface-hover)]"
              >
                <X size={13} />
              </button>
            </div>
          )}

          {/* Content Workspace (Diff Result on top when active + Original/Changed Editors + Find Difference CTA) */}
          <div className="flex flex-1 flex-col gap-4 p-3 pb-24 sm:p-4 sm:pb-6">
            {/* A. DIFF RESULT PANEL (renders cleanly above the inputs, just like Diffchecker.com) */}
            {showDiffResult && (
              <div
                ref={diffResultRef}
                className="overflow-hidden rounded-xl border border-[var(--rule-strong)] bg-[var(--surface)]"
              >
                {/* Classic Diffchecker Summary Header */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rule)] bg-[var(--surface-subtle)] px-3.5 py-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                    <span className="inline-flex items-center rounded-md bg-[var(--line-removed)] px-2 py-0.5 font-medium text-[var(--diff-removed)]">
                      −{diff.stats.removedLines + diff.stats.modifiedLines} removals
                    </span>
                    <span className="inline-flex items-center rounded-md bg-[var(--line-added)] px-2 py-0.5 font-medium text-[var(--diff-added-text)]">
                      +{diff.stats.addedLines + diff.stats.modifiedLines} additions
                    </span>
                    {diff.stats.movedLines > 0 && (
                      <span className="inline-flex items-center rounded-md bg-[var(--line-moved)] px-2 py-0.5 font-medium text-[var(--diff-moved)]">
                        ⇄ {diff.stats.movedLines} moved
                      </span>
                    )}
                    <span className="text-[11.5px] text-[var(--ink-secondary)]">
                      {similarityPct}% similar
                    </span>
                    {isDirty && (
                      <span className="rounded-md bg-[var(--line-modified)] px-2 py-0.5 font-sans text-[11px] font-medium text-[var(--diff-modified-text)]">
                        Edits pending — press Find difference
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="inline-flex rounded-lg border border-[var(--rule)] bg-[var(--surface)] p-0.5 text-[11.5px] font-medium">
                      <button
                        type="button"
                        onClick={() => setOutputView("split")}
                        className={`rounded-md px-2 py-0.5 ${
                          outputView === "split"
                            ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                        }`}
                      >
                        Split
                      </button>
                      <button
                        type="button"
                        onClick={() => setOutputView("unified")}
                        className={`rounded-md px-2 py-0.5 ${
                          outputView === "unified"
                            ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                        }`}
                      >
                        Unified
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        editorsRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "nearest" })
                      }
                      className="hidden items-center gap-1 text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] sm:inline-flex"
                    >
                      <PencilSimple size={12} />
                      <span>Edit texts</span>
                    </button>
                  </div>
                </div>

                {/* Inline Find Bar inside Diff Result */}
                {findOpen && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rule)] bg-[var(--surface-subtle)]/70 px-3.5 py-2 text-xs">
                    <div className="flex flex-1 items-center gap-2">
                      <MagnifyingGlass size={14} className="text-[var(--ink-tertiary)]" />
                      <input
                        ref={findInputRef}
                        type="search"
                        value={findQuery}
                        onChange={(e) => setFindQuery(e.target.value)}
                        placeholder="Search inside comparison…"
                        className="w-full max-w-sm rounded-md border border-[var(--rule-strong)] bg-[var(--surface)] px-2.5 py-1 text-[16px] text-[var(--ink)] focus:border-[var(--accent)] md:text-xs"
                      />
                      <span
                        role="status"
                        aria-live="polite"
                        className="whitespace-nowrap text-[11px] tabular-nums text-[var(--ink-secondary)]"
                      >
                        {findQuery.trim()
                          ? `${searchMatchRows.length} ${searchMatchRows.length === 1 ? "row" : "rows"}`
                          : ""}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setFindOpen(false);
                        setFindQuery("");
                      }}
                      aria-label="Close find"
                      className="inline-flex min-h-6 min-w-6 items-center justify-center rounded p-1 text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)]"
                    >
                      <X size={13} />
                    </button>
                  </div>
                )}

                {diff.hunks.length === 0 && (
                  <div className="flex items-center justify-center gap-2 border-b border-[var(--rule)] bg-[var(--line-added)] px-4 py-2 text-xs font-medium text-[var(--diff-added-text)]">
                    <Check size={14} weight="bold" />
                    <span>The two texts are identical under your current options.</span>
                  </div>
                )}

                {/* Diff Rows: Split or Unified */}
                {outputView === "split" ? (
                  <div
                    className={`diff-scroll w-full overflow-x-auto overflow-y-auto font-mono text-[12.5px] leading-[1.6] ${
                      isStandalone ? "max-h-[48vh]" : "max-h-[380px]"
                    }`}
                  >
                    <div className="min-w-[600px]">
                      {displayChunks.map((chunk) => {
                        if (chunk.type === "collapsed" && chunk.hiddenRows) {
                          return (
                            <button
                              key={chunk.id}
                              type="button"
                              onClick={() =>
                                setExpandedGroups((prev) => {
                                  const next = new Set(prev);
                                  next.add(chunk.id);
                                  return next;
                                })
                              }
                              className="flex w-full items-center justify-center border-y border-[var(--rule)] bg-[var(--surface-subtle)] py-1.5 font-sans text-[11.5px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
                            >
                              Show {chunk.hiddenRows.length} unchanged lines
                            </button>
                          );
                        }

                        const row = chunk.row!;
                        const isMoved = row.moveId !== null;
                        const moveInfo = isMoved ? moveLookup.get(row.moveId!) : null;
                        const isActiveHunkRow =
                          activeHunkIndex >= 0 &&
                          diff.hunks[activeHunkIndex] &&
                          row.id >= diff.hunks[activeHunkIndex].startRow &&
                          row.id < diff.hunks[activeHunkIndex].endRow;

                        const leftBg = !row.left
                          ? ""
                          : isMoved
                            ? "bg-[var(--line-moved)]"
                            : row.kind === "removed" || row.kind === "modified"
                              ? "bg-[var(--line-removed)]"
                              : "";
                        const rightBg = !row.right
                          ? ""
                          : isMoved
                            ? "bg-[var(--line-moved)]"
                            : row.kind === "added" || row.kind === "modified"
                              ? "bg-[var(--line-added)]"
                              : "";
                        const leftBar = isMoved
                          ? "bg-[var(--diff-moved)]"
                          : row.kind === "removed"
                            ? "bg-[var(--diff-removed)]"
                            : row.kind === "modified"
                              ? "bg-[var(--diff-modified)]"
                              : "bg-transparent";
                        const rightBar = isMoved
                          ? "bg-[var(--diff-moved)]"
                          : row.kind === "added"
                            ? "bg-[var(--diff-added)]"
                            : row.kind === "modified"
                              ? "bg-[var(--diff-modified)]"
                              : "bg-transparent";

                        const showMoveLeftTag =
                          isMoved && moveInfo && row.left && row.left.number === moveInfo.fromStart;
                        const showMoveRightTag =
                          isMoved && moveInfo && row.right && row.right.number === moveInfo.toStart;

                        return (
                          <div
                            key={chunk.id}
                            ref={(el) => {
                              if (el) rowRefs.current.set(row.id, el);
                              else rowRefs.current.delete(row.id);
                            }}
                            className={`grid grid-cols-2 divide-x divide-[var(--rule)] ${
                              isActiveHunkRow ? "ring-1 ring-inset ring-[var(--accent)]/45" : ""
                            }`}
                          >
                            <div
                              className={`relative flex min-w-0 ${leftBg}`}
                              style={!row.left ? { backgroundImage: "var(--filler-bg)" } : undefined}
                            >
                              <span className={`w-[3px] shrink-0 ${leftBar}`} />
                              <span className="w-10 shrink-0 select-none px-2 py-0.5 text-right text-[11px] tabular-nums text-[var(--ink-tertiary)]">
                                {row.left ? row.left.number : ""}
                              </span>
                              <div className="min-w-0 flex-1 whitespace-pre-wrap break-words py-0.5 pr-3 text-[var(--ink)]">
                                {row.left
                                  ? renderSegmentsWithSearch(
                                      row.left.segments,
                                      "left",
                                      isMoved,
                                      findQuery
                                    )
                                  : "\u00A0"}
                              </div>
                              {showMoveLeftTag && moveInfo && (
                                <span className="mr-2 mt-0.5 h-fit shrink-0 rounded bg-[var(--word-moved)] px-1.5 py-0.5 font-sans text-[11px] font-medium text-[var(--diff-moved)]">
                                  moved to {moveInfo.toStart}
                                </span>
                              )}
                            </div>

                            <div
                              className={`relative flex min-w-0 ${rightBg}`}
                              style={!row.right ? { backgroundImage: "var(--filler-bg)" } : undefined}
                            >
                              <span className={`w-[3px] shrink-0 ${rightBar}`} />
                              <span className="w-10 shrink-0 select-none px-2 py-0.5 text-right text-[11px] tabular-nums text-[var(--ink-tertiary)]">
                                {row.right ? row.right.number : ""}
                              </span>
                              <div className="min-w-0 flex-1 whitespace-pre-wrap break-words py-0.5 pr-3 text-[var(--ink)]">
                                {row.right
                                  ? renderSegmentsWithSearch(
                                      row.right.segments,
                                      "right",
                                      isMoved,
                                      findQuery
                                    )
                                  : "\u00A0"}
                              </div>
                              {showMoveRightTag && moveInfo && (
                                <span className="mr-2 mt-0.5 h-fit shrink-0 rounded bg-[var(--word-moved)] px-1.5 py-0.5 font-sans text-[11px] font-medium text-[var(--diff-moved)]">
                                  moved from {moveInfo.fromStart}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div
                    className={`diff-scroll w-full overflow-x-auto overflow-y-auto font-mono text-[12.5px] leading-[1.6] ${
                      isStandalone ? "max-h-[48vh]" : "max-h-[380px]"
                    }`}
                  >
                    {displayChunks.map((chunk) => {
                      if (chunk.type === "collapsed" && chunk.hiddenRows) {
                        return (
                          <button
                            key={chunk.id}
                            type="button"
                            onClick={() =>
                              setExpandedGroups((prev) => {
                                const next = new Set(prev);
                                next.add(chunk.id);
                                return next;
                              })
                            }
                            className="flex w-full items-center justify-center border-y border-[var(--rule)] bg-[var(--surface-subtle)] py-2 font-sans text-xs font-medium text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)]"
                          >
                            Show {chunk.hiddenRows.length} unchanged lines
                          </button>
                        );
                      }

                      const row = chunk.row!;
                      const isMoved = row.moveId !== null;
                      const moveInfo = isMoved ? moveLookup.get(row.moveId!) : null;
                      const linesToRender: Array<{
                        key: string;
                        num: number | "";
                        prefix: " " | "-" | "+" | "⇄";
                        bg: string;
                        bar: string;
                        prefixColor: string;
                        moveTag?: string;
                        content: ReactNode;
                      }> = [];

                      if (row.kind === "unchanged" && row.left) {
                        linesToRender.push({
                          key: `${row.id}-eq`,
                          num: row.left.number,
                          prefix: " ",
                          bg: "",
                          bar: "bg-transparent",
                          prefixColor: "text-[var(--ink-tertiary)]",
                          content: renderSegmentsWithSearch(row.left.segments, "left", false, findQuery),
                        });
                      } else if (row.kind === "removed" && row.left) {
                        linesToRender.push({
                          key: `${row.id}-rem`,
                          num: row.left.number,
                          prefix: isMoved ? "⇄" : "-",
                          bg: isMoved ? "bg-[var(--line-moved)]" : "bg-[var(--line-removed)]",
                          bar: isMoved ? "bg-[var(--diff-moved)]" : "bg-[var(--diff-removed)]",
                          prefixColor: isMoved
                            ? "text-[var(--diff-moved)]"
                            : "text-[var(--diff-removed)]",
                          moveTag:
                            isMoved && moveInfo && row.left.number === moveInfo.fromStart
                              ? `moved to ${moveInfo.toStart}`
                              : undefined,
                          content: renderSegmentsWithSearch(
                            row.left.segments,
                            "left",
                            isMoved,
                            findQuery
                          ),
                        });
                      } else if (row.kind === "added" && row.right) {
                        linesToRender.push({
                          key: `${row.id}-add`,
                          num: row.right.number,
                          prefix: isMoved ? "⇄" : "+",
                          bg: isMoved ? "bg-[var(--line-moved)]" : "bg-[var(--line-added)]",
                          bar: isMoved ? "bg-[var(--diff-moved)]" : "bg-[var(--diff-added)]",
                          prefixColor: isMoved
                            ? "text-[var(--diff-moved)]"
                            : "text-[var(--diff-added-text)]",
                          moveTag:
                            isMoved && moveInfo && row.right.number === moveInfo.toStart
                              ? `moved from ${moveInfo.fromStart}`
                              : undefined,
                          content: renderSegmentsWithSearch(
                            row.right.segments,
                            "right",
                            isMoved,
                            findQuery
                          ),
                        });
                      } else if (row.kind === "modified" && row.left && row.right) {
                        linesToRender.push(
                          {
                            key: `${row.id}-mod-l`,
                            num: row.left.number,
                            prefix: "-",
                            bg: "bg-[var(--line-removed)]",
                            bar: "bg-[var(--diff-removed)]",
                            prefixColor: "text-[var(--diff-removed)]",
                            content: renderSegmentsWithSearch(
                              row.left.segments,
                              "left",
                              false,
                              findQuery
                            ),
                          },
                          {
                            key: `${row.id}-mod-r`,
                            num: row.right.number,
                            prefix: "+",
                            bg: "bg-[var(--line-added)]",
                            bar: "bg-[var(--diff-added)]",
                            prefixColor: "text-[var(--diff-added-text)]",
                            content: renderSegmentsWithSearch(
                              row.right.segments,
                              "right",
                              false,
                              findQuery
                            ),
                          }
                        );
                      }

                      return (
                        <div
                          key={chunk.id}
                          ref={(el) => {
                            if (el) rowRefs.current.set(row.id, el);
                            else rowRefs.current.delete(row.id);
                          }}
                        >
                          {linesToRender.map((line) => (
                            <div key={line.key} className={`flex min-w-0 ${line.bg}`}>
                              <span className={`w-[3px] shrink-0 ${line.bar}`} />
                              <span className="w-10 shrink-0 select-none border-r border-[var(--rule)] px-2 py-0.5 text-right text-[11px] tabular-nums text-[var(--ink-tertiary)]">
                                {line.num}
                              </span>
                              <span
                                className={`w-6 shrink-0 select-none py-0.5 text-center font-semibold ${line.prefixColor}`}
                              >
                                {line.prefix}
                              </span>
                              <div className="min-w-0 flex-1 whitespace-pre-wrap break-words py-0.5 pr-3 text-[var(--ink)]">
                                {line.content}
                                {line.moveTag && (
                                  <span className="ml-2 inline-block rounded bg-[var(--word-moved)] px-1.5 py-0.5 align-middle font-sans text-[11px] font-medium text-[var(--diff-moved)]">
                                    {line.moveTag}
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Diff Footer Stats */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--rule)] bg-[var(--surface-subtle)] px-3.5 py-1.5 text-[11px] tabular-nums text-[var(--ink-secondary)]">
                  <span>
                    Original {diff.stats.leftWordCount} · Changed {diff.stats.rightWordCount} words{" "}
                    <span
                      className={
                        wordDelta > 0
                          ? "text-[var(--diff-added-text)]"
                          : wordDelta < 0
                            ? "text-[var(--diff-removed)]"
                            : ""
                      }
                    >
                      ({wordDelta > 0 ? `+${wordDelta}` : wordDelta})
                    </span>
                  </span>
                  <span>
                    {diff.stats.changeCount} {diff.stats.changeCount === 1 ? "change" : "changes"} ·{" "}
                    <span className="capitalize">{options.level}</span>
                  </span>
                </div>
              </div>
            )}

            {/* B. CLASSIC DIFFCHECKER DUAL-PANE EDITORS (Original text | Swap | Changed text) */}
            <div ref={editorsRef} className="flex flex-1 flex-col gap-3">
              {/* Mobile/Android Original ↔ Changed Tab Switcher (< md) */}
              <div className="flex items-center gap-2 md:hidden">
                <div className="grid flex-1 grid-cols-2 rounded-xl border border-[var(--rule-strong)] bg-[var(--surface)] p-1">
                  <button
                    type="button"
                    onClick={() => setMobileEditPane("left")}
                    className={`pressable flex min-h-[40px] items-center justify-between rounded-lg px-3 text-xs font-semibold ${
                      mobileEditPane === "left"
                        ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "text-[var(--ink-secondary)]"
                    }`}
                  >
                    <span>Original text</span>
                    <span className="text-[11px] tabular-nums opacity-80">{leftWords}w</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileEditPane("right")}
                    className={`pressable flex min-h-[40px] items-center justify-between rounded-lg px-3 text-xs font-semibold ${
                      mobileEditPane === "right"
                        ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "text-[var(--ink-secondary)]"
                    }`}
                  >
                    <span>Changed text</span>
                    <span className="text-[11px] tabular-nums opacity-80">{rightWords}w</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleSwap}
                  aria-label="Swap Original and Changed"
                  className="pressable inline-flex h-[48px] w-[44px] shrink-0 items-center justify-center rounded-xl border border-[var(--rule-strong)] bg-[var(--surface)] text-[var(--ink)]"
                >
                  <ArrowsLeftRight size={17} />
                </button>
              </div>

              {/* Desktop Side-by-Side Original / Swap / Changed + Mobile Active Editor */}
              <div className="relative flex flex-1 flex-col gap-3 md:flex-row md:items-stretch">
                <div
                  className={`flex min-w-0 flex-1 ${
                    mobileEditPane === "left" ? "flex" : "hidden md:flex"
                  }`}
                >
                  <LineNumberedEditor
                    side="left"
                    label="Original text"
                    fileName={leftName}
                    value={leftText}
                    placeholder="Paste original text here, or drop a local file…"
                    isEditingTitle={editingTitle === "left"}
                    isDragging={dragSide === "left"}
                    minHeightClass={
                      showDiffResult
                        ? isStandalone
                          ? "h-[240px]"
                          : "h-[210px]"
                        : isStandalone
                          ? "min-h-[380px] md:min-h-[calc(100dvh-230px)]"
                          : "h-[320px]"
                    }
                    onStartEditTitle={() => setEditingTitle("left")}
                    onChangeTitle={setLeftName}
                    onEndEditTitle={() => setEditingTitle(null)}
                    onChangeValue={(v) => {
                      setLeftText(v);
                      setActiveSampleId("custom");
                    }}
                    onPickFile={() => leftFileInputRef.current?.click()}
                    onClear={() => {
                      setLeftText("");
                      setActiveSampleId("custom");
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragSide("left");
                    }}
                    onDragLeave={() => setDragSide(null)}
                    onDrop={handleDrop("left")}
                  />
                </div>

                {/* Desktop Center Swap Button */}
                <div className="hidden items-center justify-center md:flex">
                  <button
                    type="button"
                    onClick={handleSwap}
                    title="Swap Original and Changed"
                    aria-label="Swap Original and Changed"
                    className="pressable flex h-8 w-8 items-center justify-center rounded-full border border-[var(--rule-strong)] bg-[var(--surface)] text-[var(--ink-secondary)] shadow-xs hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    <ArrowsLeftRight size={14} />
                  </button>
                </div>

                <div
                  className={`flex min-w-0 flex-1 ${
                    mobileEditPane === "right" ? "flex" : "hidden md:flex"
                  }`}
                >
                  <LineNumberedEditor
                    side="right"
                    label="Changed text"
                    fileName={rightName}
                    value={rightText}
                    placeholder="Paste changed text here, or drop a local file…"
                    isEditingTitle={editingTitle === "right"}
                    isDragging={dragSide === "right"}
                    minHeightClass={
                      showDiffResult
                        ? isStandalone
                          ? "h-[240px]"
                          : "h-[210px]"
                        : isStandalone
                          ? "min-h-[380px] md:min-h-[calc(100dvh-230px)]"
                          : "h-[320px]"
                    }
                    onStartEditTitle={() => setEditingTitle("right")}
                    onChangeTitle={setRightName}
                    onEndEditTitle={() => setEditingTitle(null)}
                    onChangeValue={(v) => {
                      setRightText(v);
                      setActiveSampleId("custom");
                    }}
                    onPickFile={() => rightFileInputRef.current?.click()}
                    onClear={() => {
                      setRightText("");
                      setActiveSampleId("custom");
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragSide("right");
                    }}
                    onDragLeave={() => setDragSide(null)}
                    onDrop={handleDrop("right")}
                  />
                </div>
              </div>

              {/* C. SIGNATURE DIFFCHECKER CENTERED "FIND DIFFERENCE" ACTION BAR */}
              <div className="flex flex-col items-center justify-center gap-2.5 pt-1 sm:flex-row sm:justify-between">
                <div className="hidden items-center gap-2 text-[11px] text-[var(--ink-tertiary)] sm:flex">
                  <span className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--diff-added)]" />
                  <span>
                    {realTimeDiff
                      ? "Real-time diff is active"
                      : "Press Find difference (⌘↵) to compare"}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={runFindDifference}
                  className={`pressable min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent-fill)] px-7 py-2.5 text-sm font-semibold text-[var(--accent-ink)] shadow-sm hover:bg-[var(--accent-fill-hover)] sm:w-auto ${
                    isStandalone ? "hidden lg:inline-flex" : "inline-flex"
                  }`}
                >
                  <Columns size={16} weight="bold" />
                  <span>{isDirty ? "Update difference" : "Find difference"}</span>
                </button>

                <div className="flex items-center gap-2 text-xs text-[var(--ink-secondary)]">
                  {isStandalone && !showDiffResult && (
                    <button
                      type="button"
                      onClick={() => loadSample("release")}
                      className="font-medium text-[var(--accent)] hover:underline"
                    >
                      Try sample diff
                    </button>
                  )}
                  {showDiffResult && (
                    <span className="hidden text-[11px] text-[var(--ink-tertiary)] sm:inline">
                      0 bytes uploaded
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Android / Mobile Sticky Bottom Dock (Standalone /diff only) */}
      {isStandalone && (
        <div
          className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-between gap-2 border-t border-[var(--rule-strong)] bg-[var(--surface)]/95 px-3 pt-2 backdrop-blur-md lg:hidden"
          style={{ paddingBottom: "calc(0.5rem + env(safe-area-inset-bottom))" }}
        >
          <button
            type="button"
            onClick={runFindDifference}
            className="pressable inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--accent-fill)] px-4 text-sm font-semibold text-[var(--accent-ink)]"
          >
            <Columns size={15} weight="bold" />
            <span>{isDirty ? "Update diff" : "Find difference"}</span>
          </button>

          {showDiffResult && (
            <div className="inline-flex overflow-hidden rounded-xl border border-[var(--rule-strong)] bg-[var(--surface-subtle)]">
              <button
                type="button"
                disabled={diff.hunks.length === 0}
                onClick={() => jumpToHunk(-1)}
                aria-label="Previous change"
                className="pressable inline-flex h-[44px] w-[40px] items-center justify-center text-[var(--ink)] disabled:opacity-35"
              >
                <ArrowUp size={15} />
              </button>
              <button
                type="button"
                disabled={diff.hunks.length === 0}
                onClick={() => jumpToHunk(1)}
                aria-label="Next change"
                className="pressable inline-flex h-[44px] w-[40px] items-center justify-center border-l border-[var(--rule)] text-[var(--ink)] disabled:opacity-35"
              >
                <ArrowDown size={15} />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setMobileToolsOpen(true)}
            aria-label="Open diff tools"
            className="pressable relative inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl border border-[var(--rule-strong)] bg-[var(--surface-subtle)] text-[var(--ink)]"
          >
            <FadersHorizontal size={17} />
            {activeToolCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--accent-fill)] px-1 text-[11px] font-bold text-white">
                {activeToolCount}
              </span>
            )}
          </button>
        </div>
      )}

      {/* Mobile / Tablet Slide-Up Tools Bottom Sheet */}
      <AnimatePresence>
        {mobileToolsOpen && (
          <motion.div
            className="fixed inset-0 z-50 flex items-end justify-center lg:hidden"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
          >
            <div
              className="absolute inset-0 bg-black/45 backdrop-blur-[2px]"
              onClick={() => setMobileToolsOpen(false)}
              aria-hidden="true"
            />
            <motion.div
              ref={mobileToolsRef}
              role="dialog"
              aria-modal="true"
              aria-label="Diff options and tools"
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={{ type: "spring", stiffness: 320, damping: 32 }}
              className="relative flex max-h-[84dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border-t border-[var(--rule-strong)] bg-[var(--surface)] text-[var(--ink)]"
              style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
            >
              <div className="flex flex-col items-center border-b border-[var(--rule)] px-4 pb-3 pt-2.5">
                <span className="mb-2 h-1 w-10 rounded-full bg-[var(--rule-strong)]" />
                <div className="flex w-full items-center justify-between">
                  <span className="text-sm font-semibold">Diff tools & options</span>
                  <button
                    type="button"
                    ref={mobileToolsCloseRef}
                    onClick={() => setMobileToolsOpen(false)}
                    aria-label="Close tools"
                    className="pressable inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)]"
                  >
                    <X size={17} />
                  </button>
                </div>
              </div>

              <div className="diff-scroll flex-1 overflow-y-auto px-4 py-4">
                {/* Quick Sample Loader inside mobile sheet */}
                <div className="mb-5">
                  <div className="mb-2 text-[11px] font-semibold text-[var(--ink-tertiary)]">
                    Load sample
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {SAMPLES.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        aria-pressed={activeSampleId === s.id}
                        onClick={() => loadSample(s.id)}
                        className={`pressable min-h-[40px] rounded-lg border px-2.5 text-xs font-medium ${
                          activeSampleId === s.id
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "border-[var(--rule)] bg-[var(--surface-subtle)] text-[var(--ink)]"
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      aria-pressed={activeSampleId === "blank"}
                      onClick={() => loadSample("blank")}
                      className="pressable min-h-[40px] rounded-lg border border-[var(--rule)] bg-[var(--surface-subtle)] px-2.5 text-xs font-medium text-[var(--ink)]"
                    >
                      Blank compare
                    </button>
                  </div>
                </div>

                {renderSidebarTools(true)}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
