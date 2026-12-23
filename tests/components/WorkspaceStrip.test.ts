/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
import type { DatabaseType } from '@/store/connectionStore'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { useResizeObserver } from '@vueuse/core'
import { nextTick } from 'vue'
import WorkspaceStrip from '@/components/layout/WorkspaceStrip.vue'

jest.mock('@vueuse/core', () => ({
  useResizeObserver: jest.fn(),
  useScroll: () => ({
    arrivedState: { left: false, right: false },
    measure: jest.fn(),
  }),
}))
jest.mock('@/components/database-browser/DbTypeIcon.vue', () => ({
  default: { template: '<i />' },
}))
jest.mock('@/components/ui/button', () => ({
  Button: { template: '<button><slot/></button>' },
}))
jest.mock('@/composables/useLiquidIndicator', () => ({
  useLiquidIndicator: () => ({
    visible: false,
    isMoving: false,
    indicatorStyle: {},
    sync: jest.fn(),
  }),
}))

enableAutoUnmount(afterEach)
afterEach(() => {
  document.body.replaceChildren()
  jest.clearAllMocks()
})

const mountStrip = (touch = true) => {
  const connections = ['one', 'two'].map((id, index) => ({
    id,
    connection: { name: `Database ${id}`, type: 'MYSQL' as DatabaseType },
    connected: !index,
    busy: !!index,
    statusLabel: index ? 'Connecting' : 'Connected',
  }))
  return mount(WorkspaceStrip, {
    attachTo: document.body,
    props: { connections, activeId: 'one', touch },
    global: {
      mocks: {
        $t: (key: string, args?: { name: string }) => args?.name ?? key,
      },
    },
  })
}

it('exposes connection state and keeps inactive close controls visible without selecting the tab', async () => {
  const view = mountStrip()
  expect(view.find('[data-tauri-drag-region]').exists()).toBe(false)
  const [first, second] = view.findAll('[role=tab]')
  expect(first.attributes('aria-controls')).toBe('query-workspace')
  expect(second.attributes('aria-label')).toBe('Database two')
  expect(second.attributes('aria-description')).toBe('Connecting')
  expect(second.attributes('aria-busy')).toBe('true')
  const close = view.findAll('.workspace-tab-close')[1]
  expect(close.classes()).not.toContain('opacity-0')
  await close.trigger('click')
  await first.trigger('keydown', { key: 'Delete' })
  expect(view.emitted('close')).toEqual([
    ['two'],
    ['one'],
  ])
  expect(view.emitted('select')).toBeUndefined()
  await second.trigger('click')
  expect(view.emitted('select')).toEqual([
    ['two'],
  ])
})

it('wraps connection navigation at both edges and reveals the newly selected tab', async () => {
  const view = mountStrip()
  const [first, second] = view.findAll('[role=tab]')
  const viewport = view.get('.workspace-strip').element
  viewport.getBoundingClientRect = () => new DOMRect(0, 0, 200, 35)
  second.element.parentElement!.getBoundingClientRect = () => new DOMRect(165 - viewport.scrollLeft, 0, 125, 35)
  await first.trigger('keydown', { key: 'ArrowLeft' })
  await view.setProps({ activeId: 'two' })
  expect(viewport.scrollLeft).toBe(90)
  expect(second.attributes('tabindex')).toBe('0')
  first.element.parentElement!.getBoundingClientRect = () => new DOMRect(-viewport.scrollLeft, 0, 125, 35)
  await second.trigger('keydown', { key: 'ArrowRight' })
  await view.setProps({ activeId: 'one' })
  expect(viewport.scrollLeft).toBe(0)
  await first.trigger('keydown', { key: 'End' })
  await second.trigger('keydown', { key: 'Home' })
  await first.trigger('keydown', { key: 'Escape' })
  expect(view.emitted('select')).toEqual([
    ['two'],
    ['one'],
    ['two'],
    ['one'],
  ])
  expect(document.activeElement).toBe(first.element)
})

it('reserves arrow controls and the drag region for desktop, and preserves modified wheel input', async () => {
  const view = mountStrip(false)
  const viewport = view.get('.workspace-strip').element
  const tabs = view.get('[role=tablist]').element
  Object.defineProperty(viewport, 'clientWidth', { value: 200 })
  Object.defineProperty(tabs, 'scrollWidth', { value: 500 })
  const resize = jest.mocked(useResizeObserver).mock.calls[0][1]
  resize([], {} as ResizeObserver)
  await nextTick()
  expect(view.attributes('data-tauri-drag-region')).toBeDefined()
  await view.get('[role=tab]').trigger('keydown', { key: 'Delete' })
  expect(view.emitted('close')).toBeUndefined()
  const [left, right] = view.findAll('.workspace-scroll-controls button')
  await right.trigger('click')
  expect(viewport.scrollLeft).toBe(200)
  await left.trigger('click')
  expect(viewport.scrollLeft).toBe(0)
  for (const extra of [
    { ctrlKey: true },
    { shiftKey: true },
    { deltaX: 8 },
  ]) {
    const wheel = new WheelEvent('wheel', { deltaY: 2, cancelable: true, ...extra })
    expect(viewport.dispatchEvent(wheel)).toBe(true)
  }
  expect(viewport.scrollLeft).toBe(0)
  viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: 2, deltaMode: WheelEvent.DOM_DELTA_LINE }))
  expect(viewport.scrollLeft).toBe(32)
  await view.setProps({ touch: true })
  expect(view.find('.workspace-scroll-controls').exists()).toBe(false)
})
