import { isTauri } from '@tauri-apps/api/core'
import { platform } from '@tauri-apps/plugin-os'

import 'virtual:uno.css'
import './assets/index.css'

const host = (): string => {
  if (!isTauri())
    return 'browser'
  try {
    return platform()
  }
  catch {
    return 'unknown'
  }
}

const target = import.meta.env.TAURI_PLATFORM
if (target === 'ios' || target === 'android') {
  void import('./mobile').then(({ mountMobile }) => mountMobile(target))
}
else {
  const os = host()
  if (['browser', 'macos', 'windows', 'linux'].includes(os))
    void import('./desktop')
  else
    void import('./mobile').then(({ mountMobile }) => mountMobile(os))
}
