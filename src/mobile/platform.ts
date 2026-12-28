const root = typeof document === 'undefined'
  ? null
  : document.documentElement

export const isMobile = root?.classList.contains('touch-app') ?? false
export const isOhos = root?.classList.contains('ohos-app') ?? false
export const hasDesktopShell = !isMobile && !isOhos
export const dragRegion = hasDesktopShell ? '' : undefined
