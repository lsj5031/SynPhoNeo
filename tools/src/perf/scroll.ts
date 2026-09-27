/** Periodic visible-content evidence; ratios exclude empty viewports (null). */
export interface ScrollSample {
  atMs: number
  inViewport: number
  loaded: number
  pending: number
  failed: number
  loadedRatio: number | null
  pendingRatio: number | null
  failedRatio: number | null
  axisDragging: boolean
}

/** Left-sample time weighting; resolution is the actual sampled interval. */
export function summarizeScroll(samples: ScrollSample[]) {
  let durationMs = 0, loadedMs = 0, pendingMs = 0, failedMs = 0, blankMs = 0
  let pendingRunMs = 0, maxPendingIntervalMs = 0, maxSampleGapMs = 0, axisDragMs = 0
  for (let i = 0; i + 1 < samples.length; i++) {
    const sample = samples[i]
    const dt = Math.max(0, samples[i + 1].atMs - sample.atMs)
    durationMs += dt
    maxSampleGapMs = Math.max(maxSampleGapMs, dt)
    if (sample.axisDragging) axisDragMs += dt
    if (sample.inViewport === 0) blankMs += dt
    loadedMs += (sample.loadedRatio ?? 0) * dt
    pendingMs += (sample.pendingRatio ?? 0) * dt
    failedMs += (sample.failedRatio ?? 0) * dt
    pendingRunMs = sample.pending > 0 ? pendingRunMs + dt : 0
    maxPendingIntervalMs = Math.max(maxPendingIntervalMs, pendingRunMs)
  }
  return {
    sampleCount: samples.length, durationMs, maxSampleGapMs, axisDragMs,
    loadedFraction: durationMs > 0 ? loadedMs / durationMs : null,
    pendingFraction: durationMs > 0 ? pendingMs / durationMs : null,
    failedFraction: durationMs > 0 ? failedMs / durationMs : null,
    blankViewportFraction: durationMs > 0 ? blankMs / durationMs : null,
    // Empty viewports are unusable, rather than falsely reporting 100% loaded.
    unloadedFraction: durationMs > 0 ? (pendingMs + failedMs + blankMs) / durationMs : null,
    maxPendingIntervalMs,
  }
}
