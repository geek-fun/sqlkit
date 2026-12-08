import {
  canGoBack,
  canGoForward,
  createSessionNavHistory,
  pruneSessionNav,
  pushSessionNav,
  stepSessionNav,
} from '@/common'

describe('sessionNavigation', () => {
  it('starts empty or seeded with an initial entry and neither direction enabled', () => {
    const empty = createSessionNavHistory()
    expect(empty).toEqual({ entries: [], index: -1 })
    expect(canGoBack(empty)).toBe(false)
    expect(canGoForward(empty)).toBe(false)

    const seeded = createSessionNavHistory('s1')
    expect(seeded).toEqual({
      entries: ['s1'],
      index: 0,
    })
    expect(canGoBack(seeded)).toBe(false)
    expect(canGoForward(seeded)).toBe(false)
  })

  it('pushes visits, deduplicates consecutive repeats, and discards forward history on branch', () => {
    let history = createSessionNavHistory('s1')
    expect(pushSessionNav(history, 's1')).toBe(history)

    history = pushSessionNav(history, 's2')
    history = pushSessionNav(history, 's3')
    expect(history).toEqual({
      entries: ['s1', 's2', 's3'],
      index: 2,
    })
    expect(canGoBack(history)).toBe(true)
    expect(canGoForward(history)).toBe(false)

    const back = stepSessionNav(history, -1)
    expect(back.targetId).toBe('s2')
    expect(canGoBack(back.history)).toBe(true)
    expect(canGoForward(back.history)).toBe(true)

    const branched = pushSessionNav(back.history, 's4')
    expect(branched).toEqual({
      entries: ['s1', 's2', 's4'],
      index: 2,
    })
    expect(canGoForward(branched)).toBe(false)
  })

  it('replaces an empty draft entry in place when creating a real session', () => {
    let history = createSessionNavHistory('s1')
    history = pushSessionNav(history, '')
    expect(history).toEqual({
      entries: ['s1', ''],
      index: 1,
    })

    const persisted = pushSessionNav(history, 's2', { replaceEmpty: true })
    expect(persisted).toEqual({
      entries: ['s1', 's2'],
      index: 1,
    })

    const back = stepSessionNav(persisted, -1)
    expect(back.targetId).toBe('s1')

    // Avoid duplicating the preceding entry if replaceEmpty resolves to it
    const deduped = pushSessionNav(history, 's1', { replaceEmpty: true })
    expect(deduped).toEqual({
      entries: ['s1'],
      index: 0,
    })
  })

  it('respects bounds when stepping and caps history length', () => {
    const seeded = createSessionNavHistory('s1')
    expect(stepSessionNav(seeded, -1)).toEqual({ history: seeded, targetId: undefined })
    expect(stepSessionNav(seeded, 1)).toEqual({ history: seeded, targetId: undefined })

    let capped = createSessionNavHistory('s1')
    capped = pushSessionNav(capped, 's2', { maxLength: 3 })
    capped = pushSessionNav(capped, 's3', { maxLength: 3 })
    capped = pushSessionNav(capped, 's4', { maxLength: 3 })
    expect(capped).toEqual({
      entries: ['s2', 's3', 's4'],
      index: 2,
    })
  })

  it('prunes removed sessions, collapses adjacent duplicates, and preserves active cursor', () => {
    let history = createSessionNavHistory('s1')
    history = pushSessionNav(history, 's2')
    history = pushSessionNav(history, 's1')
    history = pushSessionNav(history, 's3')
    // Move cursor to the second s1 (index 2)
    history = stepSessionNav(history, -1).history

    // Deleting s2 collapses [s1, s2, s1, s3] -> [s1, s3] with cursor on s1 (index 0)
    const pruned = pruneSessionNav(history, new Set(['s1', 's3']), 's1')
    expect(pruned).toEqual({
      entries: ['s1', 's3'],
      index: 0,
    })
    expect(canGoBack(pruned)).toBe(false)
    expect(canGoForward(pruned)).toBe(true)

    // Keeps draft '' entries while dropping deleted IDs
    const withDraft = pushSessionNav(createSessionNavHistory('s1'), '')
    expect(pruneSessionNav(withDraft, new Set(['s2']), '')).toEqual({
      entries: [''],
      index: 0,
    })

    // Seeds empty history from activeId when initial sessions finish loading
    expect(pruneSessionNav(createSessionNavHistory(), new Set(['s1', 's2']), 's2')).toEqual({
      entries: ['s2'],
      index: 0,
    })

    // Appends fallback activeId when the active session itself was deleted
    const afterDeleteActive = pruneSessionNav(
      {
        entries: ['s1', 's2'],
        index: 1,
      },
      new Set(['s1', 's3']),
      's3',
    )
    expect(afterDeleteActive).toEqual({
      entries: ['s1', 's3'],
      index: 1,
    })
  })
})
