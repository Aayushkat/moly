// Allows shell startup, Git subprocesses and real child processes (fake agents, stub CLIs) under parallel test load.
export const SHELL_TEST_TIMEOUT_MS = 30_000
// Longest a test waits for a child process to reach an observable state, such as exiting.
export const PROCESS_STATE_TIMEOUT_MS = 20_000
