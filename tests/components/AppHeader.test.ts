/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import AppHeader from '@/components/layout/AppHeader.vue'
import { enUS } from '@/lang/enUS'

jest.mock('@/components/layout/WindowControls.vue', () => ({
  default: { template: '<div data-window-controls />' },
}))
jest.mock('@/components/ui/button', () => ({
  Button: { template: '<button><slot /></button>' },
}))
jest.mock('@/components/ui/tooltip', () => ({
  Tooltip: { template: '<div data-tooltip><slot /></div>' },
  TooltipContent: { template: '<div data-tooltip-content><slot /></div>' },
  TooltipProvider: { template: '<div><slot /></div>' },
  TooltipTrigger: { template: '<div><slot /></div>' },
}))

const renderHeader = (props: Partial<InstanceType<typeof AppHeader>['$props']> = {}) => {
  const pinia = createPinia()
  setActivePinia(pinia)
  return mount(AppHeader, {
    props: {
      isMac: true,
      reserveTrafficLights: true,
      ...props,
    },
    global: {
      plugins: [
        pinia,
        createI18n({
          legacy: false,
          locale: 'enUS',
          messages: { enUS },
        }),
      ],
    },
  })
}

it('renders the AI Assistant button as enabled by default and emits toggleAi', async () => {
  const wrapper = renderHeader()
  const aiButton = wrapper.get('button[aria-label="AI Assistant"]')

  expect(aiButton.attributes('aria-disabled')).toBeUndefined()
  expect(wrapper.findAll('[data-tooltip-content]')[0].text()).toBe('AI Assistant')

  await aiButton.trigger('click')
  expect(wrapper.emitted('toggleAi')).toHaveLength(1)
  wrapper.unmount()
})

it('keeps the AI Assistant button visible but disabled with an explanation when disabled', async () => {
  const wrapper = renderHeader({
    disableAiButton: true,
    aiButtonDisabledReason: enUS.aside.aiAssistantInDataStudio,
  })
  const aiButton = wrapper.get('button[aria-label="AI Assistant"]')
  const tasksButton = wrapper.get('button[aria-label="Tasks"]')

  expect(aiButton.exists()).toBe(true)
  expect(aiButton.attributes('aria-disabled')).toBe('true')
  expect(wrapper.findAll('[data-tooltip-content]')[0].text()).toBe(enUS.aside.aiAssistantInDataStudio)

  await aiButton.trigger('click')
  expect(wrapper.emitted('toggleAi')).toBeUndefined()

  await tasksButton.trigger('click')
  expect(wrapper.emitted('toggleTaskManager')).toHaveLength(1)
  wrapper.unmount()
})
