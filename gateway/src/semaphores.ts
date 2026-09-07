import { QueueOverflowError } from './errors.js'

/**
 * Concurrency semaphores (PRD §6.6): thumbnails 8, list/bucket/facet/count 2.
 * Waiting requests queue; once the queue reaches maxQueue (200) new requests
 * get an immediate 503 so the frontend renders placeholders instead of an
 * ever-growing backlog.
 */
export class Semaphore {
  private queue: Array<() => void> = []
  private taken = 0

  constructor(
    public readonly capacity: number,
    public readonly maxQueue: number = 200,
  ) {}

  get inFlight(): number {
    return this.taken
  }

  get queued(): number {
    return this.queue.length
  }

  async acquire(): Promise<void> {
    // FIFO discipline: once anyone waits, latecomers queue behind them.
    if (this.queue.length === 0 && this.taken < this.capacity) {
      this.taken += 1
      return
    }
    if (this.queue.length >= this.maxQueue) throw new QueueOverflowError()
    await new Promise<void>((resolve) => {
      this.queue.push(resolve)
    })
  }

  release(): void {
    const next = this.queue.shift()
    if (next !== undefined) {
      // Hand the slot straight to the FIFO head; `taken` stays unchanged.
      next()
      return
    }
    if (this.taken > 0) this.taken -= 1
  }
}

export class SemaphorePool {
  readonly list: Semaphore
  readonly thumb: Semaphore

  constructor(listCapacity: number, thumbCapacity: number, maxQueue = 200) {
    this.list = new Semaphore(listCapacity, maxQueue)
    this.thumb = new Semaphore(thumbCapacity, maxQueue)
  }
}
