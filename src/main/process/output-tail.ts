/** The last `limit` bytes written, decoded as UTF-8 with any invalid byte shown as U+FFFD. */
export class OutputTail {
  private readonly chunks: Buffer[] = []
  private kept = 0
  private written = 0

  constructor(private readonly limit: number) {}

  push(chunk: Buffer): void {
    this.chunks.push(chunk)
    this.kept += chunk.length
    this.written += chunk.length
    let first = this.chunks[0]
    while (first !== undefined && this.kept - first.length >= this.limit) {
      this.chunks.shift()
      this.kept -= first.length
      first = this.chunks[0]
    }
  }

  text(): string {
    const tail = Buffer.concat(this.chunks)
      .subarray(Math.max(0, this.kept - this.limit))
      .toString('utf8')
    return this.written > this.limit ? `…${tail}` : tail
  }
}
