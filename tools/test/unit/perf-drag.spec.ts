import { describe, expect, it } from 'vitest'
import { assessDrag, type DragEvidence, type ListRequest } from '../../src/perf/drag.js'

const request = (offset: number, start: number, end: number | null = start + 20): ListRequest =>
  ({ path: '/api/items', start, end, ok: end !== null, offset, limit: 200 })
const evidence = (requests: ListRequest[], patch: Partial<DragEvidence> = {}): DragEvidence => ({
  dragStart: 100, releaseAt: 5100, end: 6000, visibleOffsets: [199, 200], missingOffsets: [199, 200],
  ready: true, identityMatches: true, stableLanding: true, requests, ...patch,
})

describe('axis drag acceptance', () => {
  it('allows two visible pages at a boundary and reports deferred overscan separately', () => {
    const result = assessDrag(evidence([request(0, 5200), request(200, 5200), request(400, 5300)]))
    expect(result.pass).toBe(true)
    expect(result.afterReleaseVisible).toHaveLength(2)
    expect(result.deferredOverscan).toHaveLength(1)
    expect(result.maxConcurrentBrowserListRequests).toBe(2)
  })
  it('rejects requests started during drag even if they complete after release', () => {
    const result = assessDrag(evidence([request(0, 5000, 5250), request(200, 5200)]))
    expect(result.checks.noListStartsDuringDrag).toBe(false)
    expect(result.pass).toBe(false)
  })
  it('rejects duplicate visible-page requests, missing completion, and stale landing', () => {
    expect(assessDrag(evidence([request(0, 5200), request(0, 5300), request(200, 5200)])).pass).toBe(false)
    expect(assessDrag(evidence([request(0, 5200), request(200, 5200, null)])).checks.allMissingVisiblePagesCompleted).toBe(false)
    expect(assessDrag(evidence([request(0, 5200), request(200, 5200)], { stableLanding: false })).pass).toBe(false)
    expect(assessDrag(evidence([], { ready: false, missingOffsets: [] })).pass).toBe(false)
  })
  it('rejects overscan before admission of every visible page', () => {
    const result = assessDrag(evidence([request(0, 5200), request(400, 5250), request(200, 5300)]))
    expect(result.earlyOverscan).toHaveLength(1)
    expect(result.pass).toBe(false)
  })
  it('includes other metadata and pre-drag in-flight work in aggregate concurrency', () => {
    const facet = { ...request(0, 90, 5400), path: '/api/facets', offset: null, limit: null }
    const result = assessDrag(evidence([facet, request(0, 5200), request(200, 5200)]))
    expect(result.checks.noListStartsDuringDrag).toBe(true)
    expect(result.maxConcurrentBrowserListRequests).toBe(3)
    expect(result.pass).toBe(false)
  })
  it('accepts fully cached landing with zero new page calls', () => {
    expect(assessDrag(evidence([], { missingOffsets: [] })).pass).toBe(true)
  })
})
