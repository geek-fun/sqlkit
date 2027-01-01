import { readFileSync } from 'node:fs'
import { expect, it } from '@jest/globals'
import { PNG } from 'pngjs'
import { launcherLayers } from '../scripts/ohos-icon.mjs'

it('packages a full-bleed background and a separate transparent launcher mark', () => {
  const master = readFileSync(new URL('../app-icon.png', import.meta.url))
  const original = PNG.sync.read(master)
  const layers = launcherLayers(master)
  const background = PNG.sync.read(layers.background)
  const foreground = PNG.sync.read(layers.foreground)
  expect([background.width, background.height]).toEqual([1024, 1024])
  expect([foreground.width, foreground.height]).toEqual([1024, 1024])
  expect(background.data.every((value, i) => i % 4 !== 3 || value === 255)).toBe(true)
  expect(foreground.data[3]).toBe(0)
  expect(foreground.data.some((value, i) => i % 4 === 3 && value === 255)).toBe(true)

  const { abs, round } = Math
  const error = original.data.reduce((sum, value, i) => {
    if (i % 4 === 3)
      return sum
    const alpha = foreground.data[i - i % 4 + 3] / 255
    const composite = foreground.data[i] * alpha + background.data[i] * (1 - alpha)
    return sum + abs(value - round(composite))
  }, 0)
  expect(error / (original.width * original.height * 3)).toBeLessThan(1)
})
