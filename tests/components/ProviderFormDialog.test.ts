/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { enUS } from '@/lang/enUS'
import { useAppStore } from '@/store/appStore'
import ProviderFormDialog from '@/views/setting/provider-form-dialog.vue'

jest.mock('@/datasources/storeApi', () => ({
  storeApi: {
    getSecret: jest.fn(),
    setSecret: jest.fn(),
  },
}))
jest.mock('@/components/settings', () => ({
  SettingsFeedback: { template: '<div />' },
}))
jest.mock('@/composables/useNotifications', () => ({
  toast: {
    success: jest.fn(),
  },
}))
jest.mock('@/components/ui/button', () => ({
  Button: { template: '<button><slot /></button>' },
}))
jest.mock('@/components/ui/dialog', () => Object.fromEntries(
  [
    'Dialog',
    'DialogContent',
    'DialogFooter',
    'DialogTitle',
  ]
    .map(name => [
      name,
      { template: '<div><slot /></div>' },
    ]),
))
jest.mock('@/components/ui/info-tip', () => ({
  InfoTip: { template: '<span />' },
}))
jest.mock('@/components/ui/input', () => ({
  Input: { template: '<input />' },
}))
jest.mock('@/components/ui/label', () => ({
  Label: { template: '<label><slot /></label>' },
}))
jest.mock('@/components/ui/select', () => Object.fromEntries(
  [
    'Select',
    'SelectTrigger',
    'SelectValue',
    'SelectContent',
    'SelectItem',
  ]
    .map(name => [
      name,
      { name, template: '<div><slot /></div>' },
    ]),
))

describe('provider form dialog', () => {
  it('adds TrustedRouter from its preset', async () => {
    setActivePinia(createPinia())
    const wrapper = mount(ProviderFormDialog, {
      props: { open: true },
      global: {
        plugins: [
          createI18n({
            legacy: false,
            locale: 'enUS',
            messages: { enUS },
          }),
        ],
      },
    })
    wrapper.findComponent({ name: 'Select' }).vm.$emit('update:modelValue', 'trustedrouter')
    await wrapper.findAll('button').at(-1)!.trigger('click')
    await flushPromises()
    expect(useAppStore().llmSettings.providers).toEqual([
      expect.objectContaining({
        kind: 'trustedrouter',
        name: 'TrustedRouter',
        apiCompatibility: 'openai',
        baseUrl: 'https://api.trustedrouter.com/v1',
      }),
    ])
  })
})
