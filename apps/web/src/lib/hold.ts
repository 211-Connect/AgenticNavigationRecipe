import type { Action, Tap } from '@care-plan/ui-types';

/**
 * Taps made on the page, held until the agent is free, then sent together as one run's
 * input: card actions as `actions`, answers as `taps`, own words as a new message.
 *
 * - A card action and an emergency answer are ready at once.
 * - A follow-up answer waits for its group: ready when every question in it has a pick and
 *   none takes several, or when the person presses Send. New words send everything.
 * - Nothing is sent while a run is going; `take` is called again when it ends.
 *
 * Answers are keyed by a page key: the question id for a follow-up (`fq-1`, unique in the
 * conversation), the tool call id for an emergency question (V2 gives it the same id on
 * every message).
 */
export type TapStatus = 'open' | 'held' | 'sent' | 'closed';

type Entry = { tap: Tap; group?: string; status: TapStatus };
type Group = { keys: string[]; multi: boolean; released: boolean };

export type Batch = { actions: Action[]; taps: Tap[]; message: string | null };

export class Hold {
  private actions: Action[] = [];
  private message: string | null = null;
  private entries = new Map<string, Entry>();
  private groups = new Map<string, Group>();
  private closed = new Set<string>();
  private latest = new Map<string, string>();
  private listeners = new Set<() => void>();
  private version = 0;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  getVersion = () => this.version;

  private emit() {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }

  /** A follow-up group was drawn: its question keys, and whether any takes several picks. */
  group(id: string, keys: string[], multi: boolean) {
    if (!this.groups.has(id)) this.groups.set(id, { keys, multi, released: false });
  }

  /** An emergency question was drawn under this key. V2's id points to the latest draw. */
  drawn(questionId: string, key: string) {
    if (![...this.latest.values()].includes(key)) this.latest.set(questionId, key);
  }

  /** A hotline card names the V2 question it replaces: close its latest draw. */
  closeQuestion(questionId: string) {
    const key = this.latest.get(questionId);
    if (key) this.close(key);
  }

  act(action: Action) {
    this.actions.push(action);
    this.emit();
  }

  /** A tap. A follow-up answer can change until it is sent; an emergency answer cannot. */
  tap(key: string, tap: Tap, group?: string) {
    const entry = this.entries.get(key);
    if (entry && entry.status !== 'held') return;
    if (this.closed.has(key)) return;
    this.entries.set(key, { tap, group, status: 'held' });
    this.emit();
  }

  /** "Send": the group goes with the picks it has. */
  release(group: string) {
    const g = this.groups.get(group);
    if (g && !g.released) {
      g.released = true;
      this.emit();
    }
  }

  say(text: string) {
    if (!text.trim()) return;
    this.message = text.trim();
    this.emit();
  }

  /** A hotline card replaced the question: nobody has to answer it. A held tap is dropped. */
  close(key: string) {
    const entry = this.entries.get(key);
    if (entry?.status === 'sent') return;
    this.closed.add(key);
    this.entries.delete(key);
    this.emit();
  }

  status(key: string): TapStatus {
    if (this.closed.has(key)) return 'closed';
    return this.entries.get(key)?.status ?? 'open';
  }

  picked(key: string): string[] {
    return this.entries.get(key)?.tap.picked ?? [];
  }

  private ready(entry: Entry): boolean {
    if (entry.tap.kind === 'emergency' || this.message) return true;
    const group = entry.group ? this.groups.get(entry.group) : undefined;
    if (!group) return true;
    if (group.released) return true;
    return !group.multi && group.keys.every((key) => this.entries.get(key)?.tap.picked?.length);
  }

  /** What is ready to send now, taken out of the hold. Null when nothing is. */
  take(): Batch | null {
    const taps: Tap[] = [];
    for (const entry of this.entries.values()) {
      if (entry.status === 'held' && this.ready(entry)) {
        entry.status = 'sent';
        taps.push(entry.tap);
      }
    }
    const batch: Batch = { actions: this.actions, taps, message: this.message };
    this.actions = [];
    this.message = null;
    if (!batch.actions.length && !batch.taps.length && !batch.message) return null;
    this.emit();
    return batch;
  }
}
