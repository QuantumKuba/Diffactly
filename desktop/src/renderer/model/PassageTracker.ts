// Follows passages pinned to text (AI source highlights, links) through edits
// with the engine's TrackedRange. Engine calls are async, so edits are followed
// one at a time in order, and each range remembers the text it was measured in:
// a passage made while an earlier edit is still being followed waits for the
// edit that starts from its text instead of being moved twice.
import { engine, type TrackOutcome } from "../lib/engine";
import type { Range } from "../lib/range";

export type Followed = { range: Range; passage: string; update(outcome: TrackOutcome): void };

export class PassageTracker {
  private chain: Promise<void> = Promise.resolve();
  private bases = new WeakMap<Range, string>();

  /** Notes that `range` is measured in `text`; returns a copy owned by the tracker. */
  pin(range: Range, text: string): Range {
    const own = { location: range.location, length: range.length };
    this.bases.set(own, text);
    return own;
  }

  /**
   * Queues one edit of a side (`old` → `now`). `collect` runs when the edit's
   * turn comes and lists the passages on that side; `after` runs once they moved.
   */
  follow(old: string, now: string, collect: () => Followed[], after: () => void) {
    this.chain = this.chain.then(async () => {
      const due = collect().filter((f) => (this.bases.get(f.range) ?? old) === old);
      if (!due.length) return;
      const { items } = await engine.track(old, now, due.map((f) => ({ range: f.range, passage: f.passage })));
      items.forEach((outcome, i) => {
        if (outcome.kind !== "removed") this.bases.set(outcome.range, now);
        due[i].update(outcome);
      });
      after();
    }).catch((e) => console.error("Tracking passages failed", e));
  }

  /** Resolves once every queued edit has been followed (tests, session saves). */
  settled() { return this.chain; }
}
