// Keeping the DSM session alive without waking the NAS more than it has to.
//
// DSM sweeps an idle session after a while; the app pokes it now and then to stay
// signed in. A fixed interval is either too often (the NAS's disks never sleep) or
// too rare (the session is gone when the user comes back), so this ladder starts at
// five minutes and doubles on every success — 5, 10, 20, 40 — and steps back one
// stop when the NAS says the session is gone, remembering the ceiling that held.
//
// Trouble that is not the session's fault is counted separately: a NAS that is off,
// a laptop on another network or a Wi-Fi that dropped backs off 1, 2, 5, 15 minutes
// and does not move the ladder. When the network comes back, one confirming probe
// runs at once and the normal cadence resumes.
//
// A machine that slept through a timer wakes into one late callback: that is one
// probe, not a burst. Nothing here logs a value — only the cadence, as `[perf]` lines.

import { messageOf } from "./shared";

/** The minutes between probes a healthy session climbs: 5 at first, 40 at most. */
export const KEEPALIVE_STEPS = [5, 10, 20, 40] as const;

/** The minutes between probes while the NAS cannot be reached. */
export const BACKOFF_STEPS = [1, 2, 5, 15] as const;

/** What one probe found: the session is fine, gone, or the NAS could not be asked. */
export type ProbeResult = "ok" | "expired" | "offline";

const MINUTE_MS = 60_000;

/** A timer later than its wait plus this means the machine slept through it. */
const WAKE_LATE_MS = 60_000;

export interface KeepAliveOptions {
  /** Pokes the NAS once. Rejecting counts as `offline`. */
  probe: () => Promise<ProbeResult>;
  /** The ceiling the session holds, in minutes, when it changed (to keep in the config). */
  onCeiling?: (minutes: number) => void;
  /** What the last run held: the first wait uses it instead of 5 minutes. */
  ceiling?: number;
  now?: () => number;
  /** `setTimeout`, replaceable so a test can drive the clock. Returns the cancel. */
  setTimer?: (fn: () => void, ms: number) => () => void;
}

/** How a timer callback treats the probe it is about to run. */
type Mode = "normal" | "confirm" | "wake";

/**
 * The step `minutes` names: its exact stop, else the closest one below it (a config
 * edited by hand to 30 holds at 20 rather than dropping back to the start). -1 when
 * there is none.
 */
function stepOf(minutes: number | undefined, steps: readonly number[]): number {
  if (minutes === undefined) return -1;
  let found = -1;
  for (let index = 0; index < steps.length; index++) {
    if (steps[index] <= minutes) found = index;
  }
  return found;
}

export class KeepAlive {
  private readonly probe: () => Promise<ProbeResult>;
  private readonly onCeiling: ((minutes: number) => void) | undefined;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => () => void;

  /** Where on the ladder the session is (an index into `KEEPALIVE_STEPS`). */
  private stage: number;
  /** Probes in a row that could not reach the NAS. */
  private failures = 0;
  private probes = 0;
  /** The wait the pending timer was set with, and the clock when it was set. */
  private waitMs = 0;
  private scheduledAt = 0;
  private cancel: (() => void) | null = null;
  private inFlight = false;
  private stopped = true;
  /** Bumped by `stop`, so a callback or a probe it overtook is ignored. */
  private generation = 0;

  constructor(options: KeepAliveOptions) {
    this.probe = options.probe;
    this.onCeiling = options.onCeiling;
    this.now = options.now ?? Date.now;
    this.setTimer = options.setTimer ?? ((fn, ms) => {
      const handle = setTimeout(fn, ms);
      return () => clearTimeout(handle);
    });
    const restored = stepOf(options.ceiling, KEEPALIVE_STEPS);
    this.stage = restored >= 0 ? restored : 0;
    this.waitMs = KEEPALIVE_STEPS[this.stage] * MINUTE_MS;
  }

  /** Schedules the first probe: the restored ceiling's minutes, or five. */
  start(): void {
    this.stopped = false;
    this.generation += 1;
    this.failures = 0;
    this.schedule(KEEPALIVE_STEPS[this.stage], "normal");
  }

  /** Cancels the pending probe; one already in flight is ignored when it lands. */
  stop(): void {
    this.stopped = true;
    this.generation += 1;
    this.cancelTimer();
  }

  /** One probe now, then the ladder picks the next wait. */
  async tick(): Promise<void> {
    if (this.stopped || this.inFlight) return;
    this.cancelTimer();
    await this.run("normal", false);
  }

  /** The cadence as it stands, for the log and the tests. */
  state(): { waitMs: number; stage: number; ceiling: number; failures: number; probes: number } {
    return {
      waitMs: this.waitMs,
      stage: this.stage,
      ceiling: KEEPALIVE_STEPS[this.stage],
      failures: this.failures,
      probes: this.probes,
    };
  }

  private cancelTimer(): void {
    const cancel = this.cancel;
    this.cancel = null;
    if (cancel !== null) cancel();
  }

  private schedule(minutes: number, mode: Mode): void {
    this.cancelTimer();
    if (this.stopped) return;
    const ms = minutes * MINUTE_MS;
    this.waitMs = ms;
    this.scheduledAt = this.now();
    const generation = this.generation;
    this.cancel = this.setTimer(() => {
      if (this.stopped || generation !== this.generation) return;
      // A machine that slept fires the callback late: that probe stands alone.
      const late = this.now() - this.scheduledAt > ms + WAKE_LATE_MS;
      void this.run(late ? "wake" : mode, late);
    }, ms);
  }

  /**
   * One probe, then the next wait. `late` says the machine slept through the timer:
   * that probe stands alone, and nothing is chained onto it.
   */
  private async run(mode: Mode, late: boolean): Promise<void> {
    if (this.stopped || this.inFlight) return;
    this.inFlight = true;
    this.probes += 1;
    let result: ProbeResult;
    try {
      result = await this.probe();
    } catch (error) {
      // A request that threw never got an answer: the NAS could not be asked.
      console.error(`[keepalive] probe failed: ${messageOf(error)}`);
      result = "offline";
    }
    this.inFlight = false;
    // A stop that came while the probe was out wins: no new timer, no log.
    if (this.stopped) return;

    if (result === "expired") {
      // The session died before the wait was over: the step before it is the ceiling
      // that held, and the next probe comes sooner.
      this.failures = 0;
      this.stage = Math.max(0, this.stage - 1);
      this.onCeiling?.(KEEPALIVE_STEPS[this.stage]);
      this.settle(KEEPALIVE_STEPS[this.stage], "normal", "expired");
      return;
    }

    if (result === "offline") {
      // Not the session's fault: the ladder stays where it is, the probes get rarer.
      this.failures += 1;
      const backoff = BACKOFF_STEPS[Math.min(this.failures, BACKOFF_STEPS.length) - 1];
      this.settle(backoff, "normal", "offline");
      return;
    }

    // A reachable NAS. Coming back from a stretch of failures earns one confirming
    // probe at once, never a burst; that probe does not raise the ladder either.
    if (mode === "confirm") {
      this.failures = 0;
      this.settle(KEEPALIVE_STEPS[this.stage], "normal", "ok");
      return;
    }
    if (this.failures > 0) {
      this.failures = 0;
      this.settle(0, "confirm", "ok");
      return;
    }
    if (!late && this.stage < KEEPALIVE_STEPS.length - 1) {
      this.stage += 1;
    }
    this.settle(KEEPALIVE_STEPS[this.stage], "normal", "ok");
  }

  /** Sets the next wait and writes the one `[perf]` line a probe earns. */
  private settle(minutes: number, mode: Mode, result: ProbeResult): void {
    this.schedule(minutes, mode);
    console.log(
      `[perf] keepalive ${result} step=${KEEPALIVE_STEPS[this.stage]}m wait=${Math.round(this.waitMs / MINUTE_MS)}m offline=${this.failures}`,
    );
  }
}
