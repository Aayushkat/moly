// The same lists as --font-ui and --font-mono in theme.css, for pages Moly builds outside the
// renderer. Each stack serves both systems: macOS stops at its own fonts, Windows skips them.
// Segoe UI sits before Helvetica Neue because Windows maps Helvetica to Arial.
export const UI_FONT_STACK =
  "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', 'Helvetica Neue', Helvetica, Arial, 'Segoe UI Emoji', sans-serif"
export const MONO_FONT_STACK =
  "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, 'Cascadia Mono', Consolas, monospace"
