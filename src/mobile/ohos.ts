import { invoke } from '@tauri-apps/api/core'

// ArkWeb can report Linux through the OS plugin even on HarmonyOS PCs.
export const isOhosHost = (platform: string, userAgent: string) =>
  /^(?:linux-)?(?:ohos|openharmony|harmonyos)$/i.test(platform)
  || /\b(?:OpenHarmony|HarmonyOS|OHOS)\b/i.test(userAgent)

export const showOhosLimitation = async (feature: 'filePicker') => {
  const { lang } = await import('@/lang')
  const { toast } = await import('@/composables/useNotifications')
  toast.info(lang.global.t(`ohos.${feature}`))
}

export const openOhosLink = async (target: 'account' | 'subscription' | 'pricing' | 'repository' | 'website') => {
  try {
    await invoke('open_ohos_link', { target })
  }
  catch {
    const { lang } = await import('@/lang')
    const { toast } = await import('@/composables/useNotifications')
    const t = lang.global.t
    const labels = {
      account: t('mobileAccount.manage'),
      subscription: t('plan.tab'),
      pricing: t('plan.upgrade.title'),
      repository: 'GitHub',
      website: t('pages.settings.about.website'),
    }
    toast.error(t('legal.openFailed', { document: labels[target] }))
  }
}
