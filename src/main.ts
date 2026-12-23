import { isTauri } from '@tauri-apps/api/core'
import { platform } from '@tauri-apps/plugin-os'
import 'virtual:uno.css'
import './assets/index.css'

const detectPlatform = (): string => {
  const target = import.meta.env.TAURI_ENV_PLATFORM
  if (target === 'androideabi')
    return 'android'
  if (target === 'ios' || target === 'android')
    return target
  try {
    return isTauri()
      ? platform()
      : ''
  }
  catch {
    return ''
  }
}

const start = async () => {
  const target = detectPlatform()
  if (target === 'ios' || target === 'android') {
    const { prepareTouch } = await import('./mobile')
    prepareTouch(target === 'android')
  }
  await import('./desktop')
}

void start()
