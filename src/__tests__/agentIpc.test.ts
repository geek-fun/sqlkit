import { invoke } from '@tauri-apps/api/core'
import { agentApi } from '@/datasources/agentApi'

jest.mock('@tauri-apps/api/core', () => ({
  invoke: jest.fn(),
}))

it('preserves structured context results and raw tool bodies across IPC', async () => {
  const usage = { session_id: 'chat', used_tokens: 32, capacity: 8192 }
  jest.mocked(invoke).mockResolvedValueOnce(usage).mockResolvedValueOnce(usage).mockResolvedValueOnce('plain text').mockResolvedValueOnce('{"rows":[]}')
  expect(await agentApi.getAgentContextUsage('chat', {})).toBe(usage)
  expect(await agentApi.compactAgentSession('chat', {})).toBe(usage)
  expect(await agentApi.getToolFullResult('a')).toBe('plain text')
  expect(await agentApi.getToolFullResult('b')).toBe('{"rows":[]}')
})
