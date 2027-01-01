import type { OhosHapContext } from '@ohos/hvigor-ohos-plugin'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getNode } from '@ohos/hvigor'
import { hapTasks, OhosPluginId } from '@ohos/hvigor-ohos-plugin'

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

const entry = getNode(__filename)
if (!entry)
  throw new Error('Cannot configure the SqlKit entry module')
entry.afterNodeEvaluate((node) => {
  const context = node.getContext(OhosPluginId.OHOS_HAP_PLUGIN) as OhosHapContext
  const local = join(__dirname, '.local-build.json')
  const { clientId, sandbox } = JSON.parse(readFileSync(local, 'utf8'))
  if (context.getBuildMode() === 'release' && (sandbox || !clientId))
    throw new Error('Stage production libraries and the Huawei client ID with npm run ohos -- app')
  if (clientId) {
    const manifest = context.getModuleJsonOpt()
    manifest.module.metadata = [
      ...(manifest.module.metadata ?? []).filter(item => item.name !== 'client_id'),
      { name: 'client_id', value: clientId },
    ]
    context.setModuleJsonOpt(manifest)
  }
  const profile = context.getBuildProfileOpt()
  const options = profile.buildOption ??= {}
  const ark = options.arkOptions ??= {}
  ark.buildProfileFields = {
    ...ark.buildProfileFields,
    IAP_SANDBOX: sandbox,
  }
  context.setBuildProfileOpt(profile)
})

export default { system: hapTasks, plugins: [] }
