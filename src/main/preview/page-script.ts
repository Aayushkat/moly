import type { WebContents } from 'electron'
import { t } from '../../renderer/src/strings/t'

export type PageFunction = (...args: never[]) => unknown

export function assemblePageScript(
  functions: readonly PageFunction[],
  entry: string,
  args: readonly unknown[]
): string {
  const declarations = functions.map(String).join('\n')
  return `(() => {\n${declarations}\nreturn ${entry}(...${JSON.stringify(args)});\n})()`
}

export async function runInPage(
  wc: Pick<WebContents, 'executeJavaScript'>,
  script: string,
  timeoutMs: number
): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(t('preview.pageTimeout'))), timeoutMs)
  })
  try {
    return await Promise.race([wc.executeJavaScript(script), deadline])
  } finally {
    clearTimeout(timer)
  }
}
