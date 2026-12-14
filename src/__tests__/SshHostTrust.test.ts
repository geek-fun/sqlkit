/**
 * @jest-environment jsdom
 */
import type { App } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { flushPromises } from '@vue/test-utils'
import { createApp, defineComponent, h, inject, nextTick, onUnmounted, provide, reactive } from 'vue'
import SshHostTrust from '@/components/connections/SshHostTrust.vue'

jest.mock('@tauri-apps/api/core', () => ({
  invoke: jest.fn(),
}))
jest.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, values?: { host?: string, port?: number }) =>
      values && 'host' in values
        ? `${key} ${values.host}:${values.port}`
        : key,
  }),
}))
jest.mock('@/components/ui/button', () => ({
  Button: defineComponent({
    name: 'Button',
    props: {
      type: { type: String, default: 'button' },
      disabled: { type: Boolean, default: false },
    },
    template: '<button :type="type" :disabled="disabled"><slot /></button>',
  }),
}))
jest.mock('@/components/ui/alert-dialog', () => ({
  AlertDialog: defineComponent({
    name: 'AlertDialog',
    props: {
      open: { type: Boolean, default: false },
    },
    emits: ['update:open'],
    setup(props, { emit, slots }) {
      provide('closeAlertDialog', () => emit('update:open', false))
      return () => (props.open
        ? h('div', { role: 'alertdialog' }, slots.default?.())
        : null)
    },
  }),
  AlertDialogContent: defineComponent({
    name: 'AlertDialogContent',
    emits: ['close-auto-focus'],
    setup(_, { emit, slots }) {
      onUnmounted(() => emit('close-auto-focus', new Event('close-auto-focus', { cancelable: true })))
      return () => h('div', slots.default?.())
    },
  }),
  AlertDialogHeader: { template: '<header><slot /></header>' },
  AlertDialogTitle: { template: '<h2><slot /></h2>' },
  AlertDialogDescription: { template: '<p><slot /></p>' },
  AlertDialogFooter: { template: '<footer><slot /></footer>' },
  AlertDialogCancel: defineComponent({
    name: 'AlertDialogCancel',
    props: {
      disabled: { type: Boolean, default: false },
    },
    setup(props, { slots }) {
      const close = inject<() => void>('closeAlertDialog')
      return () => h('button', {
        type: 'button',
        disabled: props.disabled,
        onClick: () => {
          if (!props.disabled)
            close?.()
        },
      }, slots.default?.())
    },
  }),
}))

const ipc = jest.mocked(invoke)
const fingerprint = 'SHA256:fixture'
const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return {
    promise,
    resolve,
  }
}
const status = (parent: Document | Element = document) => parent.querySelector('[role="status"]')
const dialog = (parent: Document | Element = document) => parent.querySelector('[role="alertdialog"]')
const button = (name: string, parent: Document | Element = document) =>
  [
    ...parent.querySelectorAll('button'),
  ].find(element => element.textContent?.trim() === name)
const click = async (name: string, parent?: Document | Element) => {
  const element = button(name, parent)
  expect(element).toBeDefined()
  element?.click()
  await flushPromises()
  await nextTick()
}

describe('sshHostTrust', () => {
  const apps: App[] = []

  const mountTrust = (host = '  jump.example.test  ', port = 2222) => {
    const props = reactive({
      host,
      port,
      refreshKey: 0,
    })
    const container = document.createElement('main')
    document.body.append(container)
    const app = createApp({
      render: () => h(SshHostTrust, { ...props }),
    })
    app.mount(container)
    apps.push(app)
    return {
      props,
      container,
    }
  }

  beforeEach(() => ipc.mockReset())

  afterEach(() => {
    while (apps.length > 0)
      apps.pop()?.unmount()
    document.body.replaceChildren()
  })

  it('validates the endpoint and refreshes the pin after the profile is tested', async () => {
    ipc.mockResolvedValueOnce(null).mockResolvedValueOnce(fingerprint)
    const { props } = mountTrust('jump.example.test', 65536)
    expect(status()).toBeNull()
    expect(ipc).not.toHaveBeenCalled()

    props.port = 22
    props.host = '   jump.example.test   '
    await flushPromises()
    await nextTick()
    expect(status()?.textContent).toContain('sshTrust.firstUse')
    expect(ipc).toHaveBeenNthCalledWith(1, 'ssh_host_fingerprint', {
      host: 'jump.example.test',
      port: 22,
    })
    expect(button('sshTrust.clear')).toBeUndefined()

    props.refreshKey++
    await flushPromises()
    await nextTick()
    expect(status()?.textContent).toContain(fingerprint)
    expect(button('sshTrust.clear')).toBeDefined()
    expect(ipc).toHaveBeenCalledTimes(2)
  })

  it('ignores a stale fingerprint response and displays a current read error', async () => {
    const stale = deferred<string>()
    ipc.mockReturnValueOnce(stale.promise).mockRejectedValueOnce(new Error('unreadable'))
    const { props } = mountTrust()
    expect(status()?.textContent).toContain('sshTrust.loading')

    props.host = 'next.example.test'
    await flushPromises()
    await nextTick()
    expect(status()?.textContent).toContain('sshTrust.readFailed')
    stale.resolve(fingerprint)
    await stale.promise
    await flushPromises()
    await nextTick()
    expect(status()?.textContent).toContain('sshTrust.readFailed')
    expect(button('sshTrust.clear')).toBeUndefined()
  })

  it('allows cancellation and waits for a successful clear before refreshing trust', async () => {
    const clear = deferred<void>()
    ipc
      .mockResolvedValueOnce(fingerprint)
      .mockReturnValueOnce(clear.promise)
      .mockResolvedValueOnce(null)
    mountTrust()
    await flushPromises()
    await nextTick()
    expect(status()?.textContent).toContain(fingerprint)

    await click('sshTrust.clear')
    expect(dialog()?.textContent).toContain('jump.example.test:2222')
    await click('sshTrust.cancel', dialog()!)
    expect(dialog()).toBeNull()
    expect(ipc).toHaveBeenCalledTimes(1)

    await click('sshTrust.clear')
    await click('sshTrust.clear', dialog()!)
    expect(ipc).toHaveBeenNthCalledWith(2, 'unpin_ssh_host', {
      host: 'jump.example.test',
      port: 2222,
    })
    expect(button('sshTrust.clearing', dialog()!)?.disabled).toBe(true)
    expect(button('sshTrust.cancel', dialog()!)?.disabled).toBe(true)
    expect(ipc).toHaveBeenCalledTimes(2)

    clear.resolve()
    await flushPromises()
    await nextTick()
    expect(dialog()).toBeNull()
    expect(status()?.textContent).toContain('sshTrust.firstUse')
    expect(ipc).toHaveBeenNthCalledWith(3, 'ssh_host_fingerprint', {
      host: 'jump.example.test',
      port: 2222,
    })
  })

  it('keeps clear errors isolated from the fingerprint status and recovers on retry', async () => {
    ipc
      .mockResolvedValueOnce(fingerprint)
      .mockRejectedValueOnce(new Error('unwritable'))
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(null)
    mountTrust()
    await flushPromises()
    await nextTick()
    expect(status()?.textContent).toContain(fingerprint)

    await click('sshTrust.clear')
    await click('sshTrust.clear', dialog()!)
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain('sshTrust.clearFailed')
    expect(status()?.textContent).toContain(fingerprint)
    expect(button('sshTrust.clear', dialog()!)?.disabled).toBe(false)
    expect(ipc).toHaveBeenCalledTimes(2)

    await click('sshTrust.cancel', dialog()!)
    expect(dialog()).toBeNull()
    expect(status()?.textContent).toContain(fingerprint)

    await click('sshTrust.clear')
    expect(dialog()?.querySelector('[role="alert"]')).toBeNull()
    await click('sshTrust.clear', dialog()!)
    expect(status()?.textContent).toContain('sshTrust.firstUse')
    expect(dialog()).toBeNull()
  })

  it('renders without colliding status ids and restores focus to its own status element', async () => {
    ipc
      .mockResolvedValueOnce(fingerprint)
      .mockResolvedValueOnce(fingerprint)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(null)
    mountTrust('hop1.example.test', 22)
    const second = mountTrust('hop2.example.test', 2222)
    await flushPromises()
    await nextTick()

    expect(document.querySelectorAll('[role="status"]')).toHaveLength(2)
    expect(document.querySelectorAll('#ssh-host-fingerprint')).toHaveLength(0)

    await click('sshTrust.clear', second.container)
    await click('sshTrust.clear', dialog(second.container)!)
    expect(status(second.container)?.textContent).toContain('sshTrust.firstUse')
    expect(document.activeElement).toBe(status(second.container))
  })
})
