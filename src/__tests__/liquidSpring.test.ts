import {
  DEFAULT_LIQUID_SPRING,
  retargetLiquidState,
  snapLiquidState,
  stepLiquidIndicator,
} from '@/utils/liquidSpring'

describe('liquidSpring', () => {
  it('stretches along the travel axis via leading/trailing edge springs and settles cleanly', () => {
    const start = {
      left: 0,
      top: 0,
      width: 80,
      height: 32,
    }
    const target = {
      left: 160,
      top: 0,
      width: 80,
      height: 32,
    }

    let state = retargetLiquidState(snapLiquidState(start), target)
    let maxWidth = start.width
    let minScaleY = 1
    let settledFrame = false

    for (let i = 0; i < 60; i++) {
      const next = stepLiquidIndicator(state, target, 1 / 60, DEFAULT_LIQUID_SPRING)
      state = next.state
      maxWidth = Math.max(maxWidth, next.frame.rect.width)
      minScaleY = Math.min(minScaleY, next.frame.scaleY)
      if (next.frame.settled) {
        settledFrame = true
        expect(next.frame.rect).toEqual(target)
        expect(next.frame.scaleX).toBe(1)
        expect(next.frame.scaleY).toBe(1)
        break
      }
    }

    expect(maxWidth).toBeGreaterThan(start.width + 10)
    expect(minScaleY).toBeLessThan(0.99)
    expect(settledFrame).toBe(true)
  })

  it('stretches vertically and reverses smoothly mid-flight without inverting span', () => {
    const a = {
      left: 8,
      top: 10,
      width: 36,
      height: 36,
    }
    const b = {
      left: 8,
      top: 180,
      width: 36,
      height: 36,
    }
    const c = {
      left: 8,
      top: 52,
      width: 36,
      height: 36,
    }

    let state = retargetLiquidState(snapLiquidState(a), b)
    for (let i = 0; i < 5; i++) {
      state = stepLiquidIndicator(state, b, 1 / 60).state
    }

    // Reverse direction mid-flight toward c while keeping existing velocity.
    state = retargetLiquidState(state, c)
    expect(state.dirY).toBe(-1)

    let settled = false
    for (let i = 0; i < 70; i++) {
      const next = stepLiquidIndicator(state, c, 1 / 60)
      state = next.state
      expect(next.frame.rect.height).toBeGreaterThanOrEqual(2)
      if (next.frame.settled) {
        settled = true
        expect(next.frame.rect).toEqual(c)
        break
      }
    }

    expect(settled).toBe(true)
  })

  it('respects jellyIntensity = 0 for thin accent bars while still stretching span', () => {
    const start = {
      left: 0,
      top: 30,
      width: 48,
      height: 2,
    }
    const target = {
      left: 120,
      top: 30,
      width: 72,
      height: 2,
    }

    let state = retargetLiquidState(snapLiquidState(start), target)
    let sawStretch = false

    for (let i = 0; i < 60; i++) {
      const next = stepLiquidIndicator(state, target, 1 / 60, {
        ...DEFAULT_LIQUID_SPRING,
        jellyIntensity: 0,
      })
      state = next.state
      expect(next.frame.scaleX).toBe(1)
      expect(next.frame.scaleY).toBe(1)
      if (next.frame.rect.width > target.width)
        sawStretch = true
      if (next.frame.settled)
        break
    }

    expect(sawStretch).toBe(true)
  })
})
