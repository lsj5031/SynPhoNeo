// The keep-alive cadence, on a clock the test owns: no window, no NAS, no waiting.
// What matters is the ladder (5/10/20/40), the step down when the session died, the
// separate network backoff (1/2/5/15), one confirming probe on recovery, and one
// probe — never a burst — after the machine slept through a timer.
import { expect, test } from "nsh/test";
import {
  BACKOFF_STEPS,
  KEEPALIVE_STEPS,
  KeepAlive,
  type KeepAliveOptions,
  type ProbeResult,
} from "../src/keepalive";

const MINUTE = 60_000;

/** A clock the test moves, with the timers `KeepAlive` asked for, in due order. */
function manualClock() {
  let time = 0;
  const timers: { due: number; fn: () => void; cancelled: boolean }[] = [];

  async function flush(): Promise<void> {
    // The probe is a promise chain; let it land before the next timer fires.
    for (let i = 0; i < 20; i++) await Promise.resolve();
  }

  async function fireDue(target: number): Promise<void> {
    for (;;) {
      const due = timers
        .filter((timer) => !timer.cancelled && timer.due <= target)
        .sort((a, b) => a.due - b.due)[0];
      if (due === undefined) return;
      timers.splice(timers.indexOf(due), 1);
      // A timer fires now, at the clock's time — which is past its due when the
      // machine slept through it (that is what makes it a wake-up probe).
      if (due.due > time) time = due.due;
      due.fn();
      await flush();
    }
  }

  return {
    now: () => time,
    setTimer: (fn: () => void, ms: number) => {
      const timer = { due: time + ms, fn, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    /** Minutes of the one pending timer, or null. */
    pendingMinutes(): number | null {
      const timer = timers.find((entry) => !entry.cancelled);
      return timer === undefined ? null : (timer.due - time) / MINUTE;
    },
    /** Moves the clock and runs every timer that came due, as waking up does. */
    async advance(minutes: number): Promise<void> {
      const target = time + minutes * MINUTE;
      await fireDue(target);
      time = target;
    },
    /** The machine slept: time passes, timers wait, then they fire late. */
    async sleep(minutes: number): Promise<void> {
      time += minutes * MINUTE;
      await fireDue(time);
    },
    async flush(): Promise<void> {
      await flush();
    },
  };
}

/** A probe answering the script, counting what it was asked. */
function scripted(answers: ProbeResult[] | ProbeResult) {
  const calls: string[] = [];
  const list = Array.isArray(answers) ? [...answers] : null;
  const probe = async (): Promise<ProbeResult> => {
    const answer = list === null ? (answers as ProbeResult) : (list.shift() ?? "ok");
    calls.push(answer);
    return answer;
  };
  return { probe, calls };
}

function make(options: Omit<KeepAliveOptions, "now" | "setTimer">, clock: ReturnType<typeof manualClock>) {
  return new KeepAlive({ ...options, now: clock.now, setTimer: clock.setTimer });
}

test("a healthy session climbs 5 → 10 → 20 → 40 minutes and stops at 40", async () => {
  const clock = manualClock();
  const probe = scripted("ok");
  const keepAlive = make({ probe: probe.probe }, clock);

  keepAlive.start();
  expect(keepAlive.state().waitMs).toBe(KEEPALIVE_STEPS[0] * MINUTE);
  expect(clock.pendingMinutes()).toBe(5);

  const waits: number[] = [];
  for (let i = 0; i < KEEPALIVE_STEPS.length; i++) {
    await clock.advance(clock.pendingMinutes() ?? 0);
    waits.push(keepAlive.state().waitMs / MINUTE);
  }

  // The first probe's success moves to 10, then 20, then 40, and 40 is the cap.
  expect(waits).toEqual([10, 20, 40, 40]);
  expect(keepAlive.state().ceiling).toBe(40);
  expect(probe.calls.length).toBe(KEEPALIVE_STEPS.length);
});

test("the ceiling the last run held is the first wait, and expiry steps down one stop", async () => {
  const clock = manualClock();
  const ceilings: number[] = [];
  const probe = scripted(["ok", "expired", "expired", "expired", "expired"]);
  const keepAlive = make({ probe: probe.probe, ceiling: 20, onCeiling: (minutes) => ceilings.push(minutes) }, clock);

  keepAlive.start();
  expect(clock.pendingMinutes()).toBe(20);

  // A success at the restored ceiling still climbs to the next stop.
  await clock.advance(20);
  expect(keepAlive.state().waitMs / MINUTE).toBe(40);

  // Every expiry gives back exactly one stop, and the new ceiling is kept.
  for (const expected of [20, 10, 5]) {
    await clock.advance(keepAlive.state().waitMs / MINUTE);
    expect(keepAlive.state().waitMs / MINUTE).toBe(expected);
  }
  // Five minutes is the floor: another expiry stays there.
  await clock.advance(5);
  expect(keepAlive.state().waitMs / MINUTE).toBe(5);
  expect(ceilings).toEqual([20, 10, 5, 5]);
});

test("a NAS that cannot be reached backs off 1 → 2 → 5 → 15 minutes and holds 15", async () => {
  const clock = manualClock();
  const probe = scripted("offline");
  const ceilings: number[] = [];
  const keepAlive = make({ probe: probe.probe, onCeiling: (minutes) => ceilings.push(minutes) }, clock);

  keepAlive.start();
  const waits: number[] = [];
  for (let i = 0; i < BACKOFF_STEPS.length + 1; i++) {
    await clock.advance(clock.pendingMinutes() ?? 0);
    waits.push(keepAlive.state().waitMs / MINUTE);
  }

  expect(waits).toEqual([1, 2, 5, 15, 15]);
  // The ladder did not move: an unreachable NAS is not a dead session.
  expect(keepAlive.state().ceiling).toBe(5);
  expect(ceilings).toEqual([]);
  expect(keepAlive.state().failures).toBe(BACKOFF_STEPS.length + 1);
});

test("recovery earns exactly one confirming probe at once, then the normal cadence", async () => {
  const clock = manualClock();
  const answers: ProbeResult[] = ["offline", "ok", "ok", "ok"];
  const probe = scripted(answers);
  const keepAlive = make({ probe: probe.probe }, clock);

  keepAlive.start();
  await clock.advance(5);
  expect(clock.pendingMinutes()).toBe(1);
  expect(keepAlive.state().failures).toBe(1);

  // The network is back: that probe, then one confirmation at once (0 ms), so both
  // answers land in the same step of the clock.
  await clock.advance(1);
  expect(probe.calls).toEqual(["offline", "ok", "ok"]);
  expect(keepAlive.state().failures).toBe(0);
  // The confirming probe does not climb the ladder: still the five-minute start.
  expect(keepAlive.state().waitMs / MINUTE).toBe(5);

  // After that, the ladder is back in charge.
  await clock.advance(5);
  expect(keepAlive.state().waitMs / MINUTE).toBe(10);
});

test("a machine that slept through the timer probes once, not a burst", async () => {
  const clock = manualClock();
  const probe = scripted("ok");
  const keepAlive = make({ probe: probe.probe }, clock);

  keepAlive.start();
  expect(clock.pendingMinutes()).toBe(5);

  // Thirty minutes pass with the machine asleep; the five-minute timer fires late.
  await clock.sleep(30);
  expect(probe.calls.length).toBe(1);
  // One probe, then the ordinary wait: no zero-delay follow-up, no climb.
  expect(keepAlive.state().waitMs / MINUTE).toBe(5);
  expect(keepAlive.state().stage).toBe(0);
  expect(clock.pendingMinutes()).toBe(5);
});

test("stop cancels the pending probe, and a probe it overtook schedules nothing", async () => {
  const clock = manualClock();
  // The probe of the second half never answers on its own: the test holds it.
  const held: { release?: (result: ProbeResult) => void } = {};
  let calls = 0;
  const keepAlive = make(
    {
      probe: () => {
        calls += 1;
        return new Promise<ProbeResult>((resolve) => {
          held.release = resolve;
        });
      },
    },
    clock,
  );

  keepAlive.start();
  keepAlive.stop();
  await clock.advance(30);
  expect(calls).toBe(0);
  expect(clock.pendingMinutes()).toBe(null);

  // One probe already out when the stop lands: its answer is ignored.
  keepAlive.start();
  await clock.advance(5);
  expect(calls).toBe(1);
  keepAlive.stop();
  held.release?.("ok");
  await clock.flush();
  expect(clock.pendingMinutes()).toBe(null);
});

test("tick probes once now and schedules the next wait", async () => {
  const clock = manualClock();
  const probe = scripted("ok");
  const keepAlive = make({ probe: probe.probe }, clock);

  keepAlive.start();
  await keepAlive.tick();
  expect(probe.calls.length).toBe(1);
  // A manual probe is an ordinary one: the ladder climbed to ten minutes.
  expect(keepAlive.state().waitMs / MINUTE).toBe(10);
  expect(clock.pendingMinutes()).toBe(10);
});
