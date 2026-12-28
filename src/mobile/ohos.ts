// ArkWeb can report Linux through the OS plugin even on HarmonyOS PCs.
export const isOhosHost = (platform: string, userAgent: string) =>
  /^(?:linux-)?(?:ohos|openharmony|harmonyos)$/i.test(platform)
  || /\b(?:OpenHarmony|HarmonyOS|OHOS)\b/i.test(userAgent)

export const showOhosLimitation = async (feature: 'filePicker') => {
  const { lang } = await import('@/lang')
  const { toast } = await import('@/composables/useNotifications')
  toast.info(lang.global.t(`ohos.${feature}`))
}
