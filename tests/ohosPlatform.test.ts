import { isOhosHost } from '@/mobile/ohos'
import capability from '../src-tauri/ohos/capabilities/main.json'

it.each([
  ['ohos', ''],
  ['linux-ohos', ''],
  ['linux', 'Mozilla/5.0 (PC; OpenHarmony 5.0) ArkWeb/1.0'],
  ['', 'Mozilla/5.0 (Tablet; HarmonyOS 6.0)'],
  ['linux', 'Mozilla/5.0 (OHOS; arm64)'],
])('recognizes HarmonyOS on %s with %s', (platform, userAgent) => {
  expect(isOhosHost(platform, userAgent)).toBe(true)
})

it.each([
  'Linux x86_64',
  'Android 13; Harmony',
  'Macintosh',
  'Windows NT 10.0',
  '',
])('keeps %s on its regular shell', (agent) => {
  expect(isOhosHost('linux', agent)).toBe(false)
})

it('limits the OHOS capability to the local main window and its registered plugins', () => {
  expect(capability).not.toHaveProperty('remote')
  expect(capability.windows).toEqual(['main'])
  expect(capability.permissions).toEqual([
    'core:default',
    'store:default',
    'os:default',
    'opener:default',
  ])
})
