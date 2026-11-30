import { createPinia, setActivePinia } from 'pinia'
import { storeApi } from '@/datasources/storeApi'
import { useAppStore } from '@/store/appStore'

jest.mock('@/datasources/storeApi', () => ({
  storeApi: {
    getSecret: jest.fn(),
    setSecret: jest.fn(),
  },
}))

describe('global system prompt persistence', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    jest.clearAllMocks()
  })

  it('round-trips the saved prompt when AI settings are loaded again', async () => {
    let persisted: unknown
    jest.mocked(storeApi.getSecret).mockImplementation(async () => persisted as never)
    jest.mocked(storeApi.setSecret).mockImplementation(async (_key, value) => {
      persisted = value
    })

    const appStore = useAppStore()
    await appStore.saveChatSettings({ systemPrompt: 'Our fiscal year starts in July.' })
    setActivePinia(createPinia())
    const reopenedAppStore = useAppStore()
    await reopenedAppStore.fetchLlmSettings()

    expect(reopenedAppStore.llmSettings.chat.systemPrompt).toBe('Our fiscal year starts in July.')
  })
})

describe('archive retention persistence', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    jest.resetAllMocks()
  })

  it('defaults old settings to 30 days and persists Never', async () => {
    let persisted: unknown = { chat: {} }
    jest.mocked(storeApi.getSecret).mockImplementation(async () => persisted as never)
    jest.mocked(storeApi.setSecret).mockImplementation(async (_key, value) => {
      persisted = value
    })
    const appStore = useAppStore()
    await appStore.fetchLlmSettings()
    expect(appStore.llmSettings.chat.archiveRetentionDays).toBe(30)
    expect(await appStore.readArchiveRetentionDays()).toBe(30)
    expect(await appStore.saveChatSettings({ archiveRetentionDays: 0 })).toEqual({ success: true })
    expect(await appStore.readArchiveRetentionDays()).toBe(0)

    setActivePinia(createPinia())
    const reopened = useAppStore()
    await reopened.fetchLlmSettings()
    expect(reopened.llmSettings.chat.archiveRetentionDays).toBe(0)
  })

  it('propagates read failures to the archive cleanup caller', async () => {
    jest.mocked(storeApi.getSecret).mockRejectedValueOnce(new Error('Settings unavailable'))
    await expect(useAppStore().readArchiveRetentionDays()).rejects.toThrow('Settings unavailable')
  })
})

it('resolves a saved conversation model independently of the Data Studio default', async () => {
  setActivePinia(createPinia())
  const provider = (id: string, model: string) => ({
    id,
    name: id,
    kind: 'openai',
    enabled: true,
    models: [model],
  })
  jest.mocked(storeApi.getSecret).mockResolvedValueOnce({
    providers: [
      provider('default', 'cloud-model'),
      provider('conversation', 'local-model'),
    ],
    models: {
      dataStudio: { selectedModelId: 'default::cloud-model', useRecommendedModel: false },
    },
  } as never)

  const appStore = useAppStore()
  await appStore.fetchLlmSettings()
  expect(appStore.getResolvedFeatureModel('dataStudio')?.provider.id).toBe('default')
  expect(appStore.getResolvedFeatureModel('dataStudio', 'conversation::local-model')?.provider.id).toBe('conversation')
  expect(appStore.getResolvedFeatureModel('dataStudio', 'missing::model')).toBeUndefined()
})
