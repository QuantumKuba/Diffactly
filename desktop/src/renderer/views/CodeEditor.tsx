// A text editor for one side (CodeMirror 6): live diff highlights, search
// matches and the marks features add (suggestions, comments, AI sources, links).
import { useEffect, useRef } from "react";
import { EditorState, Compartment, StateEffect, StateField, RangeSetBuilder, type Extension, EditorSelection } from "@codemirror/state";
import {
  EditorView, Decoration, type DecorationSet, keymap, lineNumbers, highlightActiveLine, drawSelection, placeholder as cmPlaceholder,
  gutter, GutterMarker, ViewPlugin, WidgetType, type ViewUpdate,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, undo, redo, indentWithTab } from "@codemirror/commands";
import type { EditorHighlights, HighlightStyle } from "../model/DiffDocument";
import { type Range, maxRange } from "../lib/range";
import { native } from "../lib/platform";

/** A tinted passage drawn by a feature; `id` comes back in click and hover events. */
export type EditorMark = { range: Range; className: string; id?: string; kind?: string; title?: string };

/** A small marker beside the line containing `location` (e.g. a comment bubble). */
export type GutterMark = { location: number; className: string; title?: string; onClick(): void };

export type ContextMenuItem = { label: string; action: () => void; enabled?: boolean; danger?: boolean } | "-";

export type EditorHandle = {
  view: EditorView;
  /** Screen rectangle of a range (for popover cards), or null when it's off screen. */
  rectFor(range: Range): DOMRect | null;
  focus(): void;
};

type Props = {
  text: string;
  onChange(text: string): void;
  highlights: EditorHighlights;
  placeholder: string;
  wrapLines: boolean;
  /** Line range to scroll to; changes of `focusKey` trigger it. */
  focusLines?: [number, number];
  focusKey?: string;
  /** Range to select and reveal; changes of `selectKey` trigger it. */
  selectRange?: Range;
  selectKey?: string;
  searchMatches: Range[];
  currentMatch?: Range;
  marks: EditorMark[];
  gutterMarks?: GutterMark[];
  onMarkClick?(mark: EditorMark, event: MouseEvent): void;
  onMarkHover?(mark: EditorMark | undefined): void;
  onSelectionChange(text: string, range: Range): void;
  onFocus(): void;
  onFileDrop(path: string): void;
  contextMenu?(selection: { text: string; range: Range }, at: number): ContextMenuItem[];
  onContextMenu?(items: ContextMenuItem[], x: number, y: number): void;
  onReady?(handle: EditorHandle | undefined): void;
};

/** Editors on screen, so Edit ▸ Undo can reach the focused one. */
const views = new Set<EditorView>();
export function undoInFocusedEditor(redoInstead = false): boolean {
  for (const v of views) if (v.hasFocus) return redoInstead ? redo(v) : undo(v);
  return false;
}

const setDecorations = StateEffect.define<DecorationSet>();
const decorationField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    value = value.map(tr.changes);
    for (const e of tr.effects) if (e.is(setDecorations)) value = e.value;
    return value;
  },
  provide: (f) => EditorView.decorations.from(f),
});

class ChangeMarker extends GutterMarker {
  constructor(readonly style: HighlightStyle) { super(); }
  override toDOM() { const d = document.createElement("div"); d.className = `gutter-change gutter-${this.style}`; return d; }
  override eq(other: ChangeMarker) { return other.style === this.style; }
}
const markers = new Map<HighlightStyle, ChangeMarker>();

class AddonMarker extends GutterMarker {
  constructor(readonly mark: GutterMark) { super(); }
  override toDOM() {
    const d = document.createElement("div");
    d.className = `gutter-addon ${this.mark.className}`;
    if (this.mark.title) d.title = this.mark.title;
    return d;
  }
  override eq(other: AddonMarker) { return other.mark.className === this.mark.className && other.mark.title === this.mark.title; }
}
const addonGutter = (marks: () => Map<number, GutterMark>) =>
  gutter({
    class: "cm-addon-gutter",
    lineMarker(view, line) {
      const m = marks().get(view.state.doc.lineAt(line.from).number);
      return m ? new AddonMarker(m) : null;
    },
    lineMarkerChange: (u) => u.transactions.some((t) => t.effects.some((e) => e.is(setDecorations))),
    domEventHandlers: {
      mousedown(view, line) {
        const m = marks().get(view.state.doc.lineAt(line.from).number);
        if (!m) return false;
        m.onClick();
        return true;
      },
    },
  });
const changeGutter = (styles: () => Map<number, HighlightStyle>) =>
  gutter({
    class: "cm-change-gutter",
    lineMarker(view, line) {
      const n = view.state.doc.lineAt(line.from).number;
      const s = styles().get(n);
      if (!s) return null;
      if (!markers.has(s)) markers.set(s, new ChangeMarker(s));
      return markers.get(s)!;
    },
    lineMarkerChange: (u) => u.transactions.some((t) => t.effects.some((e) => e.is(setDecorations))),
  });

function clamp(r: Range, len: number): [number, number] | null {
  const from = Math.max(0, Math.min(r.location, len)), to = Math.max(from, Math.min(maxRange(r), len));
  return r.location < 0 ? null : [from, to];
}

export function CodeEditor(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | undefined>(undefined);
  const propsRef = useRef(props);
  propsRef.current = props;
  const wrapCompartment = useRef(new Compartment());
  const styles = useRef(new Map<number, HighlightStyle>());
  const addonMarks = useRef(new Map<number, GutterMark>());
  const applyingExternal = useRef(false);

  // Create the editor once.
  useEffect(() => {
    const selectionReporter = EditorView.updateListener.of((u: ViewUpdate) => {
      if (u.docChanged && !applyingExternal.current) propsRef.current.onChange(u.state.doc.toString());
      if (u.selectionSet || u.docChanged) {
        const sel = u.state.selection.main;
        propsRef.current.onSelectionChange(u.state.sliceDoc(sel.from, sel.to), { location: sel.from, length: sel.to - sel.from });
      }
      if (u.focusChanged && u.view.hasFocus) propsRef.current.onFocus();
    });
    const markEvents = EditorView.domEventHandlers({
      mousedown(event, view) {
        const mark = markAt(view, event);
        if (mark && event.button === 0 && propsRef.current.onMarkClick) {
          // Let the click place the caret first, then open the card.
          setTimeout(() => propsRef.current.onMarkClick?.(mark, event), 0);
        }
        return false;
      },
      mousemove(event, view) {
        propsRef.current.onMarkHover?.(markAt(view, event));
        return false;
      },
      mouseleave() { propsRef.current.onMarkHover?.(undefined); return false; },
      contextmenu(event, view) {
        const p = propsRef.current;
        if (!p.contextMenu || !p.onContextMenu) return false;
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head;
        let sel = view.state.selection.main;
        if (sel.empty || pos < sel.from || pos > sel.to) {
          view.dispatch({ selection: EditorSelection.cursor(pos) });
          sel = view.state.selection.main;
        }
        event.preventDefault();
        p.onContextMenu(p.contextMenu({ text: view.state.sliceDoc(sel.from, sel.to), range: { location: sel.from, length: sel.to - sel.from } }, pos),
          event.clientX, event.clientY);
        return true;
      },
      drop(event) {
        const file = event.dataTransfer?.files?.[0];
        if (!file) return false;
        event.preventDefault();
        const path = native.fs.pathForFile(file);
        if (path) propsRef.current.onFileDrop(path);
        return true;
      },
      dragover(event) { if (event.dataTransfer?.types.includes("Files")) { event.preventDefault(); return true; } return false; },
    });
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: props.text,
        extensions: [
          addonGutter(() => addonMarks.current),
          lineNumbers(),
          changeGutter(() => styles.current),
          history(),
          drawSelection(),
          highlightActiveLine(),
          EditorState.allowMultipleSelections.of(false),
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          cmPlaceholder(props.placeholder),
          wrapCompartment.current.of(props.wrapLines ? EditorView.lineWrapping : []),
          decorationField,
          selectionReporter,
          markEvents,
          EditorView.contentAttributes.of({ spellcheck: "false", autocorrect: "off", autocapitalize: "off" }),
          scrollMarginPlugin,
        ] as Extension[],
      }),
    });
    viewRef.current = view;
    views.add(view);
    propsRef.current.onReady?.({
      view,
      rectFor(r) {
        const len = view.state.doc.length;
        const c = clamp(r, len);
        if (!c) return null;
        const a = view.coordsAtPos(c[0]), b = view.coordsAtPos(c[1], -1) ?? a;
        if (!a || !b) return null;
        return new DOMRect(Math.min(a.left, b.left), a.top, Math.max(1, Math.abs(b.right - a.left)), b.bottom - a.top);
      },
      focus: () => view.focus(),
    });
    return () => { views.delete(view); propsRef.current.onReady?.(undefined); view.destroy(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // External text changes (swap, transforms, accepted suggestions) as one undoable edit.
  useEffect(() => {
    const view = viewRef.current!;
    const current = view.state.doc.toString();
    if (current === props.text) return;
    let start = 0;
    const max = Math.min(current.length, props.text.length);
    while (start < max && current.charCodeAt(start) === props.text.charCodeAt(start)) start++;
    let endA = current.length, endB = props.text.length;
    while (endA > start && endB > start && current.charCodeAt(endA - 1) === props.text.charCodeAt(endB - 1)) { endA--; endB--; }
    applyingExternal.current = true;
    view.dispatch({ changes: { from: start, to: endA, insert: props.text.slice(start, endB) } });
    applyingExternal.current = false;
  }, [props.text]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: wrapCompartment.current.reconfigure(props.wrapLines ? EditorView.lineWrapping : []) });
  }, [props.wrapLines]);

  // Decorations: diff tints, feature marks, search matches (later ones paint on top).
  useEffect(() => {
    const view = viewRef.current!;
    const len = view.state.doc.length;
    const text = view.state.doc.toString();
    const fresh = props.highlights.text === text;
    const ranges: { from: number; to: number; deco: Decoration }[] = [];
    styles.current = new Map();
    addonMarks.current = new Map();
    for (const g of props.gutterMarks ?? []) {
      if (g.location < 0 || g.location > len) continue;
      const n = view.state.doc.lineAt(g.location).number;
      if (!addonMarks.current.has(n)) addonMarks.current.set(n, g);
    }
    if (fresh) {
      for (const l of props.highlights.lines) {
        if (l.line > view.state.doc.lines) continue;
        styles.current.set(l.line, l.style);
        const line = view.state.doc.line(l.line);
        ranges.push({ from: line.from, to: line.from, deco: Decoration.line({ class: `line-${l.style}` }) });
      }
      for (const w of props.highlights.words) {
        const c = clamp(w.range, len);
        if (c && c[1] > c[0]) ranges.push({ from: c[0], to: c[1], deco: Decoration.mark({ class: `word-${w.style}` }) });
      }
    }
    for (const m of props.marks) {
      const c = clamp(m.range, len);
      if (!c) continue;
      const attributes: Record<string, string> = {};
      if (m.id) attributes["data-mark-id"] = m.id;
      if (m.kind) attributes["data-mark-kind"] = m.kind;
      if (m.title) attributes.title = m.title;
      if (c[1] > c[0]) ranges.push({ from: c[0], to: c[1], deco: Decoration.mark({ class: m.className, attributes }) });
      else ranges.push({ from: c[0], to: c[0], deco: Decoration.widget({ widget: new CaretWidget(m.className), side: 1 }) });
    }
    for (const r of props.searchMatches) {
      const c = clamp(r, len);
      if (!c || c[1] <= c[0]) continue;
      const current = props.currentMatch && props.currentMatch.location === r.location && props.currentMatch.length === r.length;
      ranges.push({ from: c[0], to: c[1], deco: Decoration.mark({ class: current ? "search-current" : "search-match" }) });
    }
    ranges.sort((a, b) => a.from - b.from || (a.deco.startSide - b.deco.startSide));
    const builder = new RangeSetBuilder<Decoration>();
    for (const r of ranges) builder.add(r.from, r.to, r.deco);
    view.dispatch({ effects: setDecorations.of(builder.finish()) });
  }, [props.highlights, props.marks, props.gutterMarks, props.searchMatches, props.currentMatch, props.text]);

  // Scroll to a change.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !props.focusKey || !props.focusLines) return;
    const n = Math.min(Math.max(1, props.focusLines[0]), view.state.doc.lines);
    const line = view.state.doc.line(n);
    view.dispatch({ effects: EditorView.scrollIntoView(line.from, { y: "center" }) });
    flash(view, n, Math.min(props.focusLines[1], view.state.doc.lines));
  }, [props.focusKey]);

  // Select and reveal a range.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !props.selectKey || !props.selectRange) return;
    const c = clamp(props.selectRange, view.state.doc.length);
    if (!c) return;
    view.dispatch({ selection: EditorSelection.range(c[0], c[1]), effects: EditorView.scrollIntoView(c[0], { y: "center" }) });
  }, [props.selectKey]);

  // Bring the current search match into view.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !props.currentMatch) return;
    const c = clamp(props.currentMatch, view.state.doc.length);
    if (c) view.dispatch({ effects: EditorView.scrollIntoView(c[0], { y: "center" }) });
  }, [props.currentMatch?.location, props.currentMatch?.length]);

  return <div className="code-editor" ref={host} />;
}

/** A zero-length mark (e.g. where a deleted passage was), drawn as a thin caret. */
class CaretWidget extends WidgetType {
  constructor(readonly className: string) { super(); }
  override toDOM() { const s = document.createElement("span"); s.className = `${this.className} mark-caret`; return s; }
  override eq(other: CaretWidget) { return other.className === this.className; }
}

function markAt(view: EditorView, event: MouseEvent): EditorMark | undefined {
  const el = (event.target as HTMLElement | null)?.closest?.("[data-mark-id]") as HTMLElement | null;
  if (!el) return undefined;
  const pos = view.posAtDOM(el);
  return { id: el.dataset.markId, kind: el.dataset.markKind, className: el.className, range: { location: pos, length: el.textContent?.length ?? 0 } };
}

function flash(view: EditorView, from: number, to: number) {
  requestAnimationFrame(() => {
    for (let n = from; n <= to; n++) {
      const dom = view.domAtPos(view.state.doc.line(n).from).node as HTMLElement;
      const line = (dom.nodeType === 1 ? dom : dom.parentElement)?.closest(".cm-line");
      if (!line) continue;
      line.classList.remove("flash");
      void (line as HTMLElement).offsetWidth;
      line.classList.add("flash");
    }
  });
}

const scrollMarginPlugin = ViewPlugin.fromClass(class {}, {
  provide: () => EditorView.scrollMargins.of(() => ({ top: 40, bottom: 40 })),
});
