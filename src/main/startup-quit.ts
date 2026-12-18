interface QuitEvent {
  preventDefault(): void
}

// A quit that arrives while the app starts would close the window under start(); it waits instead,
// and start() runs it once its own quit handling is in place and the start is done.
export class StartupQuit {
  private starting = false
  private quitHeld = false

  // From the single-instance lock on: a second copy quits before it and is never held.
  begin(): void {
    this.starting = true
  }

  hold(event: QuitEvent): boolean {
    if (!this.starting) return false
    event.preventDefault()
    this.quitHeld = true
    return true
  }

  release(): boolean {
    const held = this.quitHeld
    this.starting = false
    this.quitHeld = false
    return held
  }
}
