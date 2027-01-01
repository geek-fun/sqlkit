import type { LlmProvider } from '@/store/appStore'

const TRUSTEDROUTER_KIND = 'trustedrouter'

export const providerCustomHeaders = ({ kind }: Pick<LlmProvider, 'kind'>): Record<string, string> | undefined =>
  kind === TRUSTEDROUTER_KIND
    ? { 'X-Title': 'SqlKit' }
    : undefined

export const providerModelsUrl = ({ kind, baseUrl }: Pick<LlmProvider, 'kind' | 'baseUrl'>): string | null =>
  kind === TRUSTEDROUTER_KIND
    ? `${baseUrl}/models?output_modalities=text&view=compact`
    : null
