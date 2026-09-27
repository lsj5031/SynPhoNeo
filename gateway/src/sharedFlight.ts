/** A shared load owns its signal; consumers only cancel their own interest. */
export class SharedFlight<T> {
  private readonly pending = new Map<string, {
    controller: AbortController
    promise: Promise<T>
    consumers: number
  }>()

  has(key: string): boolean { return this.pending.has(key) }

  async run(key: string, loader: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted()
    let flight = this.pending.get(key)
    if (flight === undefined) {
      const controller = new AbortController()
      const created = { controller, consumers: 0, promise: Promise.resolve().then(() => {
        controller.signal.throwIfAborted()
        return loader(controller.signal)
      }) }
      flight = created
      this.pending.set(key, created)
      // Identity check: an abandoned flight must not remove its replacement.
      const clear = (): void => {
        if (this.pending.get(key) === created) this.pending.delete(key)
      }
      void created.promise.then(clear, clear)
    }
    const current = flight
    current.consumers += 1
    return new Promise<T>((resolve, reject) => {
      let done = false
      const leave = (): boolean => {
        if (done) return false
        done = true
        signal?.removeEventListener('abort', abort)
        current.consumers -= 1
        return true
      }
      const abort = (): void => {
        if (!leave()) return
        if (current.consumers === 0) {
          if (this.pending.get(key) === current) this.pending.delete(key)
          current.controller.abort()
        }
        reject(signal?.reason)
      }
      signal?.addEventListener('abort', abort, { once: true })
      void current.promise.then(
        value => { if (leave()) resolve(value) },
        error => { if (leave()) reject(error) },
      )
    })
  }
}
