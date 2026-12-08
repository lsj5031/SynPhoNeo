// The stub network, with the two things cold-start tests need: a delay on one
// kind of request (a slow NAS) and a count of how many thumbnail requests are in
// flight at the same time (the client's concurrency limit).
import type { StubRequest, StubResponse } from "nsh/test";

type Handler = (request: StubRequest) => StubResponse | Promise<StubResponse>;

export interface NetworkStats {
  /** Thumbnail requests made. */
  thumbs: number;
  /** The most thumbnail requests that were in flight together. */
  peak: number;
  inflight: number;
}

export interface NetworkOptions {
  /** Delay for `Browse.Timeline` (the request a cold NAS is slow at). */
  timelineMs?: number;
  /** Delay for a thumbnail request, or a function of its URL. */
  thumbMs?: number | ((url: string) => number);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function instrument(
  routes: Record<string, StubResponse | Handler>,
  options: NetworkOptions = {},
): { routes: Record<string, StubResponse | Handler>; stats: NetworkStats } {
  const stats: NetworkStats = { thumbs: 0, peak: 0, inflight: 0 };
  const out: Record<string, StubResponse | Handler> = {};

  for (const [key, value] of Object.entries(routes)) {
    if (typeof value !== "function") {
      out[key] = value;
      continue;
    }
    out[key] = async (request: StubRequest) => {
      const isThumb = request.url.includes("SYNO.Foto.Thumbnail");
      if (!isThumb) {
        const response = await value(request);
        const isTimeline = (request.body ?? "").includes("SYNO.Foto.Browse.Timeline");
        const delay = isTimeline ? (options.timelineMs ?? 0) : 0;
        if (delay > 0) await sleep(delay);
        return response;
      }

      // Measured from the request going out to its body being in hand: the slot
      // the client holds, which is what a concurrency limit is about.
      stats.thumbs += 1;
      stats.inflight += 1;
      if (stats.inflight > stats.peak) stats.peak = stats.inflight;
      try {
        const response = await value(request);
        const delay = typeof options.thumbMs === "function" ? options.thumbMs(request.url) : (options.thumbMs ?? 0);
        if (delay > 0) await sleep(delay);
        return response;
      } finally {
        stats.inflight -= 1;
      }
    };
  }
  return { routes: out, stats };
}
