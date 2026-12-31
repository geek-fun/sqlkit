import { bindMobileBack } from './back'
import './touch.css'

export const prepareTouch = (android = false) => {
  document.querySelector('meta[name="viewport"]')?.setAttribute(
    'content',
    'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content',
  )
  const root = document.documentElement
  root.classList.add('touch-app')
  const viewport = window.visualViewport
  let width = window.innerWidth
  let fullHeight = window.innerHeight
  const resize = () => {
    if (viewport && Math.abs(viewport.scale - 1) > 0.01)
      return
    const height = viewport?.height ?? window.innerHeight
    // Android can resize both viewports, whereas WebKit shrinks only the visual viewport.
    if (width !== window.innerWidth || height > fullHeight) {
      width = window.innerWidth
      fullHeight = window.innerHeight
    }
    root.classList.toggle('keyboard-open', Math.max(fullHeight, window.innerHeight) - height > 100)
    root.style.setProperty('--touch-height', `${height}px`)
    root.style.setProperty('--touch-top', `${viewport?.offsetTop ?? 0}px`)
  }
  const ohos = root.classList.contains('ohos-app')
  const stopBack = android || ohos
    ? bindMobileBack(ohos)
    : undefined
  resize()
  viewport?.addEventListener('resize', resize)
  viewport?.addEventListener('scroll', resize)
  window.addEventListener('resize', resize)
  return () => {
    stopBack?.()
    viewport?.removeEventListener('resize', resize)
    viewport?.removeEventListener('scroll', resize)
    window.removeEventListener('resize', resize)
    root.classList.remove('keyboard-open', 'touch-app')
    root.style.removeProperty('--touch-height')
    root.style.removeProperty('--touch-top')
  }
}
