import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hapTasks } from '@ohos/hvigor-ohos-plugin'

// The pinned ability creates ArkWeb internally and exposes no DOM storage option.
// Enable localStorage for the main workspace before ArkTS compilation.
const enableWorkspaceStorage = () => {
  const source = join(__dirname, 'oh_modules/@ohos-rs/ability/src/main/ets/webview/DefaultWebview.ets')
  if (!existsSync(source))
    return

  const contents = readFileSync(source, 'utf8')
  const anchor = '\n    .javaScriptAccess(data?.javascriptEnable)'
  const enabled = `${anchor}\n    .domStorageAccess(true)`
  if (contents.includes(enabled))
    return
  if (!contents.includes(anchor))
    throw new Error('Check DOM storage support in the installed @ohos-rs/ability WebBuilder')

  // Replace the local file without writing through an OHPM cache hard link.
  const temporary = `${source}.tmp`
  writeFileSync(temporary, contents.replace(anchor, enabled))
  renameSync(temporary, source)
}

enableWorkspaceStorage()

export default { system: hapTasks, plugins: [] }
