/**
 * The browser's localStorage, or null when it cannot be reached (blocked, private mode). The one place that asks for it;
 * the journal store and the state modules call this instead of keeping their own copy.
 *
 * Not unified on purpose: the three "newer format" policies differ and each stays where it is.
 *  - Settings (state/settings.ts): a newer version reads as defaults and reports `newer`, so the app does not overwrite it
 *    by itself; only a deliberate change by the user writes v:1.
 *  - Equipment (state/equipment-store.ts): a newer version reads as the naked eye; the only writer is the child's own pick.
 *  - Last place (state/last-place.ts): only v:2 and the old city-id text are read; anything else falls back to Seoul.
 * The journal keeps its own, stricter rule in journal/journal-store.ts: a newer journal is never written in that session.
 */
export function defaultStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
