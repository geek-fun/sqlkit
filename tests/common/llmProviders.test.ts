import { providerCustomHeaders, providerModelsUrl } from '@/common/llmProviders'

describe('llmProviders', () => {
  it('names the app on TrustedRouter requests only', () => {
    expect(providerCustomHeaders({ kind: 'trustedrouter' })).toEqual({ 'X-Title': 'SqlKit' })
    expect(providerCustomHeaders({ kind: 'openrouter' })).toBeUndefined()
  })

  it('lists TrustedRouter text models from the provider base URL', () => {
    expect(providerModelsUrl({ kind: 'trustedrouter', baseUrl: 'https://api.trustedrouter.com/v1' }))
      .toBe('https://api.trustedrouter.com/v1/models?output_modalities=text&view=compact')
    expect(providerModelsUrl({ kind: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1' })).toBeNull()
  })
})
