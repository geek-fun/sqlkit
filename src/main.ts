import { invoke, isTauri } from '@tauri-apps/api/core'
import { platform } from '@tauri-apps/plugin-os'
import { isOhosHost } from './mobile/ohos'
import 'virtual:uno.css'
import './assets/index.css'

const detectPlatform = (): string => {
  const target = import.meta.env.TAURI_ENV_PLATFORM
  if (target === 'androideabi')
    return 'android'
  if (target === 'ios' || target === 'android' || target === 'ohos')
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
  else if (isOhosHost(target, navigator.userAgent)) {
    document.documentElement.classList.add('ohos-app')
    if (await invoke<boolean>('ohos_handheld').catch(() => false)) {
      const { prepareTouch } = await import('./mobile')
      prepareTouch()
    }
  }
  await import('./desktop')
}

void start()
