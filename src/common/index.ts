/**
 * Convert object to plain JavaScript object (serializable)
 */
export const pureObject = <T>(obj: T): T => JSON.parse(JSON.stringify(obj)) as T

export * from './agentPrompt'
export * from './aiPermissions'
export * from './avatarExpiry'
export * from './avatarFailure'
export * from './avatarRefresh'
export * from './chatTurnHistory'
export * from './codeHighlight'
export * from './entitlement'
export * from './llmProviders'
export * from './sessionExpiry'
export * from './sessionLifecycle'
export * from './sessionList'
export * from './sessionNavigation'
export * from './sessionPhase'
export * from './sessionTime'

export * from './sessionTitle'

export * from './sqlParser'
export * from './toolCallPresentation'
