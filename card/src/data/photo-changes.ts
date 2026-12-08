// The changes of saved photos that are on their way and those that were refused,
// by photo. Kept by the card, so that they outlive the Photos panel when another
// tab is chosen.

/** A change that is sent. */
export type Change = 'star' | 'delete';

/** A copy of `map` without the photo, and with `value` for it, as the latest. */
function changed<T>(map: ReadonlyMap<string, T>, uid: string, value: T | null): Map<string, T> {
  const next = new Map(map);
  next.delete(uid);
  if (value !== null) {
    next.set(uid, value);
  }
  return next;
}

export class PhotoChanges {
  /** The changes on their way. */
  sending: ReadonlyMap<string, Change> = new Map();
  /** The codes of the refused changes, the latest last. */
  refused: ReadonlyMap<string, string> = new Map();
  private readonly listeners = new Set<() => void>();

  /** Calls `listener` after each change; returns its removal. */
  listen(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** A change of the photo is sent, or answered (null). */
  send(uid: string, change: Change | null): void {
    this.sending = changed(this.sending, uid, change);
    this.tell();
  }

  /** A change of the photo was refused, or its refusal is no longer shown (null). */
  refuse(uid: string, code: string | null): void {
    this.refused = changed(this.refused, uid, code);
    this.tell();
  }

  /** No refusal is shown any more. */
  clearRefused(): void {
    if (this.refused.size > 0) {
      this.refused = new Map();
      this.tell();
    }
  }

  private tell(): void {
    this.listeners.forEach((listener) => listener());
  }
}
