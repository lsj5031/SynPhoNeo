import { describe, expect, it } from 'vitest'
import { QueueOverflowError } from '../../src/errors.js'
import { Semaphore, SemaphorePool } from '../../src/semaphores.js'

describe('Semaphore (PRD §6.6: thumb 8 / list-class 2, queue > 200 → 503)', () => {
  it('admits up to capacity and queues the rest FIFO', async () => {
    const sem = new Semaphore(2, 200)
    await sem.acquire()
    await sem.acquire()
    expect(sem.inFlight).toBe(2)

    const order: number[] = []
    const third = sem.acquire().then(() => order.push(3))
    const fourth = sem.acquire().then(() => order.push(4))
    expect(sem.queued).toBe(2)

    sem.release()
    await third
    expect(order).toEqual([3])
    expect(sem.inFlight).toBe(2)

    sem.release()
    await fourth
    expect(order).toEqual([3, 4])

    sem.release()
    sem.release()
    expect(sem.inFlight).toBe(0)
    expect(sem.queued).toBe(0)
  })

  it('rejects with QueueOverflowError once the queue reaches maxQueue', async () => {
    const sem = new Semaphore(1, 3)
    await sem.acquire()
    for (let i = 0; i < 3; i += 1) {
      void sem.acquire()
    }
    expect(sem.queued).toBe(3)
    await expect(sem.acquire()).rejects.toBeInstanceOf(QueueOverflowError)
    expect(sem.queued).toBe(3)
    sem.release()
  })

  it('hand-transfers slots on release so inFlight never exceeds capacity', async () => {
    const sem = new Semaphore(2, 200)
    await sem.acquire()
    await sem.acquire()
    const waiters = [sem.acquire(), sem.acquire(), sem.acquire()]
    sem.release()
    sem.release()
    sem.release()
    await Promise.all(waiters)
    expect(sem.inFlight).toBe(2)
    sem.release()
    sem.release()
    expect(sem.inFlight).toBe(0)
  })

  it(' SemaphorePool wires the PRD classes', () => {
    const pool = new SemaphorePool(2, 8, 200)
    expect(pool.list.capacity).toBe(2)
    expect(pool.thumb.capacity).toBe(8)
    expect(pool.list.maxQueue).toBe(200)
  })
})

it('removes aborted FIFO waiters without releasing occupied slots or displacing survivors', async () => {
  const sem = new Semaphore(1, 2)
  await sem.acquire()
  const controller = new AbortController()
  const obsolete = sem.acquire(controller.signal)
  const survivor = sem.acquire()
  controller.abort()
  await expect(obsolete).rejects.toMatchObject({ name: 'AbortError' })
  expect(sem.queued).toBe(1)
  expect(sem.inFlight).toBe(1)
  await expect(sem.acquire(controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  sem.release()
  await survivor
  expect(sem.queued).toBe(0)
  expect(sem.inFlight).toBe(1)
  sem.release()
  expect(sem.inFlight).toBe(0)
})
