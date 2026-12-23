import { onBackButtonPress } from '@tauri-apps/api/app'

const layer = ':is([role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"])[data-state="open"]'
const controls = `${layer}, [data-mobile-back]`
const target = () => {
  const layers = document.querySelectorAll<HTMLElement>(layer)
  return layers[layers.length - 1]
    ?? document.querySelector<HTMLElement>('[data-mobile-back="utility"]')
    ?? document.querySelector<HTMLElement>('[data-mobile-back]:not([inert] *)')
}

const dismiss = () => {
  const top = target()
  if (!top)
    return
  if (top.hasAttribute('data-mobile-back')) {
    top.click()
    return
  }
  // Use the same dismiss guards as the keyboard, including unsaved changes.
  const focused = document.activeElement
  const receiver = focused && top.contains(focused)
    ? focused
    : top
  receiver.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
}

// Tauri owns Android Back whenever a listener exists. Return control at the root.
export const bindAndroidBack = () => {
  let listener: Awaited<ReturnType<typeof onBackButtonPress>> | undefined
  let updating = false
  let stopped = false
  const sync = async () => {
    if (updating)
      return
    updating = true
    try {
      while (Boolean(listener) !== (!stopped && Boolean(target()))) {
        if (listener) {
          await listener.unregister()
          listener = undefined
        }
        else {
          listener = await onBackButtonPress(dismiss)
        }
      }
    }
    catch { console.warn('Could not update the Android back handler') }
    finally { updating = false }
  }
  const observer = new MutationObserver((records) => {
    if (records.some(record => record.type === 'attributes'
      || [
        ...record.addedNodes,
        ...record.removedNodes,
      ].some(node => node instanceof Element
        && (node.matches(controls) || node.querySelector(controls))))) {
      void sync()
    }
  })
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributeFilter: ['data-mobile-back', 'data-state'],
  })
  void sync()
  return () => {
    stopped = true
    observer.disconnect()
    void sync()
  }
}
