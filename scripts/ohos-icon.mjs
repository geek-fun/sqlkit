import { Buffer } from 'node:buffer'
import { PNG } from 'pngjs'

// The SqlKit master has a white mark on a full-bleed blue gradient.
// Sample the gradient on both sides of each stroke, including its antialiased edge.
export const launcherLayers = (source) => {
  const { width, height, data } = PNG.sync.read(source)
  if (width !== 1024 || height !== 1024)
    throw new Error('HarmonyOS requires a 1024 × 1024 app-icon.png')
  if (data.some((value, i) => i % 4 === 3 && value !== 255))
    throw new Error('Use the opaque, unmasked SqlKit launcher artwork')

  const background = {
    width,
    height,
    data: Buffer.from(data),
  }
  const foreground = new PNG({ width, height })
  const axis = Array.from({ length: width }, (_, x) => x)
  const edge = 4
  const splitStroke = (left, right) => {
    axis.slice(1, right - left).forEach((dx) => {
      const offset = (left + dx) * 4
      const t = dx / (right - left)
      ;[0, 1, 2].forEach((channel) => {
        const start = data[left * 4 + channel]
        background.data[offset + channel] = Math.round(start + (data[right * 4 + channel] - start) * t)
        foreground.data[offset + channel] = 255
      })
      // Red has the strongest contrast between the white mark and the blue field.
      const base = background.data[offset]
      const alpha = (data[offset] - base) / (255 - base)
      foreground.data[offset + 3] = Math.round(255 * Math.max(0, alpha))
    })
  }

  axis.forEach((y) => {
    const row = y * width
    const mark = axis.filter(x => data[(row + x) * 4] > 170)
    let left = 0
    mark.forEach((x, i) => {
      if (!i || x - mark[i - 1] > 2 * edge)
        left = x - edge
      if (i + 1 === mark.length || mark[i + 1] - x > 2 * edge) {
        if (left < 0 || x + edge >= width)
          throw new Error('Expected a white mark surrounded by the blue gradient')
        splitStroke(row + left, row + x + edge)
      }
    })
  })
  if (!foreground.data.some(value => value))
    throw new Error('No foreground found in app-icon.png')
  return {
    foreground: PNG.sync.write(foreground),
    background: PNG.sync.write(background),
  }
}
