import { useSyncExternalStore } from "react";

/**
 * The renderer's stand-in for SwiftUI's ObservableObject: models call
 * `changed()` after mutating, and views subscribed with `useModel` re-render.
 */
export class Observable {
  private listeners = new Set<() => void>();
  private version = 0;
  private scheduled = false;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = () => this.version;

  /** Announces a change. Several calls in one tick notify once. */
  changed() {
    this.version++;
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      for (const l of [...this.listeners]) l();
    });
  }
}

/** Re-renders the component whenever `model` announces a change. */
export function useModel<T extends Observable | undefined | null>(model: T): T {
  useSyncExternalStore(
    model ? model.subscribe : noopSubscribe,
    model ? model.getVersion : zero,
  );
  return model;
}

const noopSubscribe = () => () => {};
const zero = () => 0;

let counter = 0;
/** A random-enough unique id (UUID format, like the macOS app's). */
export function uuid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID().toUpperCase();
  return `00000000-0000-4000-8000-${(Date.now() + ++counter).toString(16).padStart(12, "0")}`.toUpperCase();
}
