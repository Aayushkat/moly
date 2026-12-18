import './main.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { loadBoardAnswers, pruneReplyDrafts } from './board-answers'
import { currentPlatform, markPlatform } from './platform'
import { reportUnsentDraft } from './unsent-draft'
import { connectStore, loadOrchestrators, loadSystemLocale, run } from './store'
import { setCopyPlatform } from './strings/t'

if (import.meta.env.DEV) {
  void import('react-grab')
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root element')

markPlatform()
setCopyPlatform(currentPlatform())
loadBoardAnswers()
// The locale before the state, so a window in System opens in the Mac's language, not English first;
// the state loads even when the locale cannot be read.
run(loadSystemLocale().finally(() => run(connectStore().then(pruneReplyDrafts))))
run(loadOrchestrators())
reportUnsentDraft()
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>
)
