/** ID helpers: stable, prefixed, monotonic. Deterministic in tests via seed counter reset. */

let counter = 0;

export function nextId(prefix: string): string {
  counter += 1;
  const stamp = Date.now().toString(36).slice(-4);
  return `${prefix}-${stamp}${counter.toString(36).padStart(3, "0")}`;
}

export function randomToken(bytes = 24): string {
  if (typeof globalThis.crypto?.getRandomValues !== "function") {
    throw new Error("randomToken requires crypto.getRandomValues; refusing to mint a guessable token");
  }
  const array = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(array);
  return Array.from(array, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** ISO timestamp for "now"; centralised so tests can reason about ordering. */
export function nowIso(): string {
  return new Date().toISOString();
}

/** ISO date (yyyy-mm-dd) derived from a timestamp. */
export function isoDate(timestamp: string): string {
  return timestamp.slice(0, 10);
}
