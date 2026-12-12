/**
 * Visited pins (SPEC §14.3): listings opened on the map in this browser fade to 72 %. Only listing ids are kept,
 * in localStorage (a UI preference: never sent to the server, not in the URL).
 */
export const SEEN_KEY = "aqar:seen-listings";
export const SEEN_MAX = 500;

/** Adds `id` as the newest entry, without duplicates, keeping the newest SEEN_MAX. */
export function addSeen(list: readonly number[], id: number, max = SEEN_MAX): number[] {
  const next = list.filter((x) => x !== id);
  next.push(id);
  return next.length > max ? next.slice(next.length - max) : next;
}

/** Parses the stored list; anything malformed reads as empty. */
export function parseSeen(raw: string | null): number[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x) && x > 0).slice(-SEEN_MAX) : [];
  } catch {
    return [];
  }
}

export function loadSeen(): number[] {
  try {
    return parseSeen(window.localStorage.getItem(SEEN_KEY));
  } catch {
    return [];
  }
}

export function saveSeen(list: readonly number[]) {
  try {
    window.localStorage.setItem(SEEN_KEY, JSON.stringify(list));
  } catch {
    // Storage full or blocked: the fade is only a hint.
  }
}
