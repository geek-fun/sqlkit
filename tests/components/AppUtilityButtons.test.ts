/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import AppUtilityButtons from '@/components/layout/AppUtilityButtons.vue'
import { enUS } from '@/lang/enUS'

jest.mock('@/components/ui/button', () => ({
  Button: { template: '<button><slot /></button>' },
}))
jest.mock('@/components/ui/tooltip', () => ({
  Tooltip: { template: '<div data-tooltip><slot /></div>' },
  TooltipContent: { template: '<div data-tooltip-content><slot /></div>' },
  TooltipProvider: { template: '<div><slot /></div>' },
  TooltipTrigger: { template: '<div><slot /></div>' },
}))

const renderButtons = (props: Partial<InstanceType<typeof AppUtilityButtons>['$props']> = {}) => {
  const pinia = createPinia()
  setActivePinia(pinia)
  return mount(AppUtilityButtons, {
    props: {
      activePanel: null,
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

it('renders the AI Assistant button as enabled by default and emits toggle', async () => {
  const wrapper = renderButtons()
  const aiButton = wrapper.get('button[aria-label="AI Assistant"]')

  expect(aiButton.attributes('aria-disabled')).toBeUndefined()
  expect(wrapper.findAll('[data-tooltip-content]')[0].text()).toBe('AI Assistant')

  await aiButton.trigger('click')
  expect(wrapper.emitted('toggle')).toEqual([
    ['ai'],
  ])
  wrapper.unmount()
})

it('keeps the AI Assistant button visible but disabled with an explanation when disabled', async () => {
  const wrapper = renderButtons({
    disableAiButton: true,
    aiButtonDisabledReason: enUS.aside.aiAssistantInDataStudio,
  })
  const aiButton = wrapper.get('button[aria-label="AI Assistant"]')
  const tasksButton = wrapper.get('button[aria-label="Tasks"]')

  expect(aiButton.exists()).toBe(true)
  expect(aiButton.attributes('aria-disabled')).toBe('true')
  expect(wrapper.findAll('[data-tooltip-content]')[0].text()).toBe(enUS.aside.aiAssistantInDataStudio)

  // The button still reports the intent; AppLayout gates the panel behind the upgrade dialog.
  await aiButton.trigger('click')
  expect(wrapper.emitted('toggle')).toEqual([
    ['ai'],
  ])

  await tasksButton.trigger('click')
  expect(wrapper.emitted('toggle')).toEqual([
    ['ai'],
    ['tasks'],
  ])
  wrapper.unmount()
})
