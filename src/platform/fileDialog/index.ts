import * as dialog from '@tauri-apps/plugin-dialog'
import { showOhosLimitation } from '@/mobile/ohos'
import { isOhos } from '@/mobile/platform'

const unavailable = async () => {
  await showOhosLimitation('filePicker')
  return null
}

export const open: typeof dialog.open = isOhos ? unavailable : dialog.open
export const save: typeof dialog.save = isOhos ? unavailable : dialog.save
