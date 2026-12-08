/** @jest-environment jsdom */
import { flushPromises, mount } from '@vue/test-utils'
import CodeCopyBlock from '@/views/setting/code-copy-block.vue'

jest.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}))
jest.mock('@/components/ui/button', () => ({
  Button: { template: '<button><slot /></button>' },
}))

it('copies the code prop rather than the click event object', async () => {
  const writeText = jest.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  })

  const command = 'codex mcp add data-studio -- npx -y @geek-fun/data-studio-mcp@latest'
  const wrapper = mount(CodeCopyBlock, {
    props: { code: command, label: 'Copy command' },
  })

  await wrapper.get('button').trigger('click')
  await flushPromises()

  expect(writeText).toHaveBeenCalledTimes(1)
  expect(writeText).toHaveBeenCalledWith(command)
  expect(wrapper.get('[role="status"]').text()).toBe('pages.settings.mcp.install.copied')
})
