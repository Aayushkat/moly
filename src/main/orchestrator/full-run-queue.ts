// Runs a project's full test command one at a time, whichever task asks, in the order they ask.
export class FullRunQueue {
  private readonly tails = new Map<string, Promise<unknown>>()

  run<T>(projectId: string, job: () => Promise<T>): Promise<T> {
    const result = (this.tails.get(projectId) ?? Promise.resolve()).then(job, job)
    this.tails.set(
      projectId,
      result.catch(() => {})
    )
    return result
  }
}
