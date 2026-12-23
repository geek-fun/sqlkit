/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
import { onBackButtonPress } from '@tauri-apps/api/app'
import { prepareTouch } from '@/mobile'

jest.mock('@/mobile/touch.css', () => ({}))

jest.mock('@tauri-apps/api/app', () => ({
  onBackButtonPress: jest.fn(),
}))
const originalViewport = Object.getOwnPropertyDescriptor(window, 'visualViewport')
const setViewport = (value: unknown) => Object.defineProperty(window, 'visualViewport', { configurable: true, value })
const root = document.documentElement
let close: (() => void) | undefined

afterEach(() => {
  close?.()
  close = undefined
  if (originalViewport)
    Object.defineProperty(window, 'visualViewport', originalViewport)
  else Reflect.deleteProperty(window, 'visualViewport')
  document.body.replaceChildren()
  document.head.querySelector('meta[name=viewport]')?.remove()
  root.classList.remove('touch-app')
  root.style.removeProperty('--touch-top')
  root.style.removeProperty('--touch-height')
  jest.useRealTimers()
  jest.restoreAllMocks()
})

const prepare = () => {
  close = prepareTouch()
}
it('resizes the workspace above the keyboard without treating pinch zoom as a layout change', () => {
  const viewport = Object.assign(new EventTarget(), { height: 812, offsetTop: 0, scale: 1 })
  setViewport(viewport)
  const meta = document.createElement('meta')
  meta.name = 'viewport'
  document.head.append(meta)
  prepare()
  expect(meta.content).toContain('viewport-fit=cover')
  expect(root.classList.contains('touch-app')).toBe(true)
  expect(root.style.getPropertyValue('--touch-height')).toBe('812px')
  viewport.height = 430
  viewport.dispatchEvent(new Event('resize'))
  viewport.offsetTop = 28
  viewport.dispatchEvent(new Event('scroll'))
  expect(root.style.getPropertyValue('--touch-top')).toBe('28px')
  viewport.scale = 2
  viewport.height = 215
  viewport.dispatchEvent(new Event('resize'))
  expect(root.style.getPropertyValue('--touch-height')).toBe('430px')
})
it('uses the window height when visualViewport is unavailable', () => {
  setViewport(undefined)
  prepare()
  expect(root.style.getPropertyValue('--touch-height')).toBe(`${window.innerHeight}px`)
  expect(root.style.getPropertyValue('--touch-top')).toBe('0px')
})

it('handles fractional viewport scale and restores the device inset after keyboard dismissal', () => {
  const viewport = Object.assign(new EventTarget(), { height: window.innerHeight, scale: 1.00001 })
  setViewport(viewport)
  prepare()
  viewport.height -= 260
  viewport.dispatchEvent(new Event('resize'))
  expect(root.classList.contains('keyboard-open')).toBe(true)
  viewport.height += 260
  viewport.dispatchEvent(new Event('resize'))
  expect(root.classList.contains('keyboard-open')).toBe(false)
  close?.()
  viewport.dispatchEvent(new Event('resize'))
  expect(root.style.getPropertyValue('--touch-height')).toBe('')
})

const settle = () => new Promise(resolve => setTimeout(resolve, 0))
it('dismisses the top Android layer before the tree and releases Back at the root', async () => {
  const unregister = jest.fn()
  const subscribe = jest.mocked(onBackButtonPress)
  subscribe.mockResolvedValue({ unregister } as Awaited<ReturnType<typeof onBackButtonPress>>)
  close = prepareTouch(true)
  expect(subscribe).not.toHaveBeenCalled()
  const tree = document.createElement('button')
  tree.dataset.mobileBack = 'tree'
  tree.onclick = () => tree.remove()
  document.body.append(tree)
  await settle()
  const dismiss = subscribe.mock.calls[0][0]
  const dialog = document.createElement('div')
  dialog.setAttribute('role', 'dialog')
  dialog.dataset.state = 'open'
  dialog.onkeydown = event => event.key === 'Escape' && dialog.remove()
  document.body.append(dialog)
  dismiss({ canGoBack: true })
  expect(dialog.isConnected).toBe(false)
  expect(tree.isConnected).toBe(true)
  dismiss({ canGoBack: true })
  await settle()
  expect(tree.isConnected).toBe(false)
  expect(subscribe).toHaveBeenCalledTimes(1)
  expect(unregister).toHaveBeenCalledTimes(1)
})

it('removes a pending Back listener even if the dialog closes before registration resolves', async () => {
  let finish!: () => void
  const unregister = jest.fn()
  jest.mocked(onBackButtonPress).mockImplementationOnce(() => new Promise((resolve) => {
    finish = () => resolve({ unregister } as Awaited<ReturnType<typeof onBackButtonPress>>)
  }))
  document.body.innerHTML = '<div role="dialog" data-state="open"></div>'
  close = prepareTouch(true)
  document.body.replaceChildren()
  finish()
  await settle()
  expect(unregister).toHaveBeenCalledTimes(1)
})
