// Small shared helpers for the app and the library.

/** Wall-clock start, for the perf lines the README quotes. */
export const startedAt = Date.now();

/** 20067 → "20,067" */
export function formatCount(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
