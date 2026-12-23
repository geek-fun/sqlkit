/** @jest-environment jsdom */
import type { AgentToolCall } from '@/store/dataStudioStore'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mount } from '@vue/test-utils'
import AgentMessageBubble from '@/components/agent-message-bubble.vue'
import { enUS } from '@/lang/enUS'
import { zhCN } from '@/lang/zhCN'

let mockMessages: Record<string, any> = enUS
jest.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, values: Record<string, string> = {}) => {
      const text = key.split('.').reduce<unknown>((value, key) => value && typeof value === 'object'
        ? (value as Record<string, unknown>)[key]
        : undefined, mockMessages)
      return typeof text === 'string'
        ? text.replace(/\{(\w+)\}/g, (_match, name) => values[name] ?? name)
        : key
    },
  }),
}))

jest.mock('@/components/markdown-render.vue', () => ({ template: '<div />' }))
jest.mock('@/store/dataStudioStore', () => ({
  useDataStudioStore: () => ({ toolResultFullBodies: {} }),
}))
jest.mock('@/store/connectionStore', () => ({
  useConnectionStore: () => ({
    getConnectionById: () => ({ name: 'Development database' }),
  }),
}))
jest.mock('@/components/ui/button', () => ({
  Button: { template: '<button><slot /></button>' },
}))

const call: AgentToolCall = {
  id: 'call',
  toolName: 'sqlkit__execute_ddl',
  args: { connection_id: 'dev', sql: 'CREATE TABLE example(id INT)' },
  status: 'denied',
  riskLevel: 'destructive',
  requiresConfirmation: false,
  result: 'Manage denied',
  denial: {
    kind: 'permission',
    source: 'connection',
    connectionId: 'db',
    action: 'manage',
    message: 'Manage denied',
  },
}
const render = (tool = call, locale = 'enUS', canRetry = true) => {
  mockMessages = locale === 'zhCN'
    ? zhCN
    : enUS
  return mount(AgentMessageBubble, {
    props: {
      message: {
        role: 'assistant',
        status: 'done',
        toolCalls: [tool],
      },
      canRetry,
    },
  })
}

describe('tool outcome notices', () => {
  it('keeps blocked action, connection, required permission and source visible outside details', async () => {
    const wrapper = render()
    const notice = wrapper.get('[role="alert"]')
    expect(notice.text()).toContain('Blocked by permissions — action not executed')
    expect(notice.text()).toContain('Development database')
    expect(notice.text()).toContain('Required:')
    expect(notice.text()).toContain('connection’s AI permissions')
    expect(wrapper.get('.tool-verb-label').text()).toBe('Blocked')
    expect(notice.element.closest('details')).toBeNull()
    expect(wrapper.get('.activity-item-details').attributes('open')).toBeUndefined()
    expect(wrapper.find('.result-preview-denied').exists()).toBe(false)
    await notice.findAll('button')[0].trigger('click')
    expect(wrapper.emitted('reviewPermissions')?.[0]).toEqual([call])
    await notice.findAll('button')[1].trigger('click')
    expect(wrapper.emitted('retryToolCall')?.[0]).toEqual([call])
  })

  it('labels an earlier denial as history after the user sends a new request', async () => {
    const wrapper = render()
    await wrapper.setProps({ historical: true })
    expect(wrapper.get('[role="note"]').text()).toContain('Previous attempt blocked')
  })

  it('distinguishes user rejection without offering to change permissions', () => {
    const wrapper = render({
      ...call,
      denial: { ...call.denial!, kind: 'user' },
    })
    expect(wrapper.get('[role="alert"]').text()).toContain('Rejected by you — action not executed')
    expect(wrapper.get('.tool-verb-label').text()).toBe('Rejected')
    expect(wrapper.text()).not.toContain('Review permissions')
  })

  it('localizes rejection and disables recovery while the previous run is still settling', () => {
    const wrapper = render(call, 'zhCN', false)
    expect(wrapper.get('[role="alert"]').text()).toContain('权限不足，操作未执行')
    expect(wrapper.findAll('button').every(button => button.attributes('disabled') !== undefined)).toBe(true)
  })

  it.each(['error', 'interrupted'] as const)('never labels a %s call as executed', (status) => {
    const wrapper = render({ ...call, status, denial: undefined })
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    expect(wrapper.get('.tool-verb-label').text()).not.toContain('Executed')
    expect(wrapper.find('.activity-status-icon.done').exists()).toBe(false)
  })

  it.each(['error', 'denied'] as const)('identifies unavailable sources with status %s', (status) => {
    const wrapper = render({
      ...call,
      status,
      denial: { kind: 'unavailable', source: 'unknown', message: 'Saved connection is no longer available' },
    })
    expect(wrapper.get('[role="alert"]').text()).toContain('Action unavailable — action not executed')
    expect(wrapper.get('[role="alert"]').text()).toContain('Saved connection is no longer available')
    expect(wrapper.text()).not.toContain('Review permissions')
  })

  it('shows invalid input as a tool error without permission recovery', () => {
    const wrapper = render({
      ...call,
      status: 'error',
      denial: { kind: 'invalid_input', source: 'unknown', message: 'Missing table name' },
    })
    const notice = wrapper.get('[role="alert"]').text()
    expect(notice).toContain('Tool execution failed')
    expect(notice).toContain('Missing table name')
    expect(notice).not.toContain('Review permissions')
  })

  it.each([
    'pending',
    'executing',
    'done',
    'error',
    'denied',
    'interrupted',
  ] as const)(
    'keeps tool call details closed by default when status is %s',
    (status) => {
      const denial = status === 'denied'
        ? call.denial
        : undefined
      const wrapper = render({
        ...call,
        status,
        denial,
      })
      const details = wrapper.get('details.activity-item-details').element as HTMLDetailsElement
      expect(details.hasAttribute('open')).toBe(false)
    },
  )

  it('does not auto-expand or collapse tool call details across status transitions', async () => {
    const executingTool: AgentToolCall = {
      ...call,
      status: 'executing',
      result: undefined,
      denial: undefined,
    }
    const completedTool: AgentToolCall = {
      ...executingTool,
      status: 'done',
      result: '{"rows":[]}',
    }
    const wrapper = render(executingTool)
    const details = wrapper.get('details.activity-item-details').element as HTMLDetailsElement
    expect(details.hasAttribute('open')).toBe(false)

    await wrapper.setProps({
      message: {
        role: 'assistant',
        status: 'done',
        toolCalls: [completedTool],
      },
    })
    expect(details.hasAttribute('open')).toBe(false)

    // If the user explicitly opens a tool call while executing, finishing must not collapse it.
    await wrapper.setProps({
      message: {
        role: 'assistant',
        status: 'streaming',
        toolCalls: [executingTool],
      },
    })
    details.setAttribute('open', '')
    await wrapper.setProps({
      message: {
        role: 'assistant',
        status: 'done',
        toolCalls: [completedTool],
      },
    })
    expect(details.hasAttribute('open')).toBe(true)
  })

  it('does not apply pre-wrap whitespace to rendered thinking markdown', () => {
    const sfc = readFileSync(join(__dirname, '../components/agent-message-bubble.vue'), 'utf8')
    const activityBodyBlock = sfc.match(/\.activity-body\s*\{([^}]*)\}/)?.[1] ?? ''
    const thinkingBodyBlock = sfc.match(/\.activity-body\.thinking-body\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(activityBodyBlock).not.toContain('white-space: pre-wrap')
    expect(thinkingBodyBlock).toContain('white-space: normal')
  })

  it('styles user messages as a neutral glass container instead of solid primary', () => {
    const sfc = readFileSync(join(__dirname, '../components/agent-message-bubble.vue'), 'utf8')
    const css = readFileSync(join(__dirname, '../assets/index.css'), 'utf8')
    const userContentBlock = sfc.match(/\.user-content\s*\{([^}]*)\}/)?.[1] ?? ''
    const lightBlock = css.slice(css.indexOf('{') + 1, css.indexOf('}'))
    const darkBlock = css.match(/\.dark \{([^}]+)\}/)?.[1] ?? ''

    expect(userContentBlock).not.toContain('var(--primary)')
    expect(userContentBlock).toContain('var(--chat-user-glass-bg)')
    expect(userContentBlock).toContain('var(--chat-user-glass-border)')
    expect(userContentBlock).toContain('var(--chat-user-glass-shadow)')
    expect(userContentBlock).toContain('color: hsl(var(--foreground))')
    expect(userContentBlock).toContain('backdrop-filter:')

    ;[
      '--chat-user-glass-bg',
      '--chat-user-glass-border',
      '--chat-user-glass-shadow',
    ].forEach((token) => {
      expect(lightBlock).toContain(token)
      expect(darkBlock).toContain(token)
    })
  })

  it('renders assistant responses directly on the canvas without an outer bubble box', () => {
    const sfc = readFileSync(join(__dirname, '../components/agent-message-bubble.vue'), 'utf8')
    const assistantBlock = sfc.match(/\.assistant-content\s*\{([^}]*)\}/)?.[1] ?? ''
    const errorBlock = sfc.match(/\.message-error \.assistant-content\s*\{([^}]*)\}/)?.[1] ?? ''
    const preCodeBlock = sfc.match(/\.markdown-body :deep\(pre > code\)\s*\{([^}]*)\}/)?.[1] ?? ''

    expect(assistantBlock).toContain('background: transparent')
    expect(assistantBlock).not.toContain('var(--muted)')
    expect(errorBlock).toContain('border-radius:')
    expect(preCodeBlock).toContain('padding: 14px 16px')
    expect(sfc).not.toMatch(/\.markdown-body :deep\(pre code\)\s*\{[^}]*padding:\s*0/)
  })
})
