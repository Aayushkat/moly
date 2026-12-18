import { app, shell } from 'electron'
import { browserFileCommand, runOpenCommand } from './desktop-open'
import { platform } from './platform'
import { stat } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isBrowserUrl, isFileUrl } from '../shared/web-url'
import { hasCode } from './errno'
import { t } from '../renderer/src/strings/t'

// Link files make a browser follow the address inside them rather than show them.
const LINK_FILE = /\.(?:webloc|fileloc|inetloc|url|desktop)$/i

export async function openBrowserLink(url: string): Promise<void> {
  if (!isBrowserUrl(url)) throw new Error(t('chat.openLinkFailed'))
  if (!isFileUrl(url)) {
    try {
      await shell.openExternal(url)
    } catch (error) {
      throw new Error(t('chat.openLinkFailed'), { cause: error })
    }
    return
  }
  const path = fileURLToPath(url)
  let info
  try {
    info = await stat(path)
  } catch (error) {
    if (hasCode(error, 'ENOENT') || hasCode(error, 'ENOTDIR')) {
      throw new Error(t('chat.fileLinkMissing'), { cause: error })
    }
    throw new Error(t('chat.openLinkFailed'), { cause: error })
  }
  if (!info.isFile() || LINK_FILE.test(path)) throw new Error(t('chat.openLinkFailed'))
  try {
    const browser = await app.getApplicationInfoForProtocol('https://example.com')
    if (!browser.path) throw new Error(t('chat.openLinkFailed'))
    await runOpenCommand(
      browserFileCommand(platform, browser.path, pathToFileURL(path).href + new URL(url).hash)
    )
  } catch (error) {
    throw new Error(t('chat.openLinkFailed'), { cause: error })
  }
}
