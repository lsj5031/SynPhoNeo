import { describe, expect, it } from 'vitest'
import { summarizeScroll, type ScrollSample } from '../../src/perf/scroll.js'

function sample(atMs: number, loaded: number, pending: number, failed = 0): ScrollSample {
  const inViewport = loaded + pending + failed
  return { atMs, loaded, pending, failed, inViewport, axisDragging: false,
    loadedRatio: inViewport ? loaded / inViewport : null,
    pendingRatio: inViewport ? pending / inViewport : null,
    failedRatio: inViewport ? failed / inViewport : null }
}

describe('scroll visibility summary', () => {
  it('weights actual sample intervals and keeps failures distinct from pending', () => {
    const result = summarizeScroll([sample(0, 2, 0), sample(100, 1, 1), sample(300, 0, 1, 1), sample(400, 2, 0)])
    expect(result.loadedFraction).toBe(0.5)
    expect(result.pendingFraction).toBe(0.375)
    expect(result.failedFraction).toBe(0.125)
    expect(result.unloadedFraction).toBe(0.5)
    expect(result.maxPendingIntervalMs).toBe(300)
    expect(result.maxSampleGapMs).toBe(200)
  })
  it('counts empty viewports as unloaded and resets separated pending intervals', () => {
    const result = summarizeScroll([sample(0, 0, 1), sample(100, 1, 0), sample(200, 0, 1), sample(300, 0, 0), sample(400, 1, 0)])
    expect(result.unloadedFraction).toBe(0.75)
    expect(result.blankViewportFraction).toBe(0.25)
    expect(result.maxPendingIntervalMs).toBe(100)
  })
  it('reports missing duration honestly and records drag exposure without a frame-readiness gate', () => {
    expect(summarizeScroll([]).unloadedFraction).toBeNull()
    const result = summarizeScroll([{ ...sample(0, 0, 1), axisDragging: true }, sample(100, 1, 0)])
    expect(result.axisDragMs).toBe(100)
    expect(result.unloadedFraction).toBe(1)
    expect(result).not.toHaveProperty('pass')
  })
})
