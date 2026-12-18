// Runs for one key one at a time, in call order; runs for different keys overlap.
export class KeyedQueue {
  private readonly tails = new Map<string, Promise<void>>()

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const result = (this.tails.get(key) ?? Promise.resolve()).then(fn)
    const release = (): void => {
      if (this.tails.get(key) === tail) this.tails.delete(key)
    }
    const tail = result.then(release, release)
    this.tails.set(key, tail)
    return result
  }

  // Resolves once every run started so far has settled.
  async drain(): Promise<void> {
    await Promise.all(this.tails.values())
  }
}
