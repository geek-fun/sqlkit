import type { DownloadEvent, Update } from '@tauri-apps/plugin-updater'
import { relaunch } from '@tauri-apps/plugin-process'
import { check } from '@tauri-apps/plugin-updater'
import { useLocalStorage } from '@vueuse/core'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { hasDesktopShell } from '@/mobile/platform'
import { toast } from './useNotifications'

// Module-scope state ensures `useAppUpdater()` behaves as a shared composable:
// every call site reads from and writes to the same refs (App.vue triggers the
// check, UpdateNotification.vue renders the result, SettingsPage.vue inspects it).
const skipVersion = useLocalStorage('sqlkit-skip-version', '')
const updateAvailable = ref(false)
const updateInfo = ref<Update | null>(null)
const isChecking = ref(false)
const isUpToDate = ref(false)
let includeSkippedInCheck = false
const isDownloading = ref(false)
const isInstalling = ref(false)
const isRestarting = ref(false)

/** Accumulated downloaded bytes for the current update download */
const downloadedBytes = ref(0)
/** Total content length (from Started event) */
const contentLength = ref(0)
/** Download progress as percentage 0–100, null when not downloading */
const downloadProgress = computed(() => {
  if (!isDownloading.value || contentLength.value <= 0)
    return null
  return Math.round((downloadedBytes.value / contentLength.value) * 100)
})

/** Persistent update error message — shown inline in the notification card instead of a fleeting toast */
const updateError = ref('')

export function useAppUpdater() {
  const { t } = useI18n()

  const checkForUpdates = async (showToast = false, options: { includeSkipped?: boolean } = {}): Promise<Update | null> => {
    if (!hasDesktopShell)
      return null
    if (isChecking.value) {
      includeSkippedInCheck ||= !!options.includeSkipped
      return null
    }
    if (isDownloading.value || isInstalling.value || isRestarting.value)
      return null

    try {
      isChecking.value = true
      isUpToDate.value = false
      includeSkippedInCheck = !!options.includeSkipped
      updateError.value = ''
      const update = await check()
      isUpToDate.value = !update

      if (update && (includeSkippedInCheck || update.version !== skipVersion.value)) {
        updateAvailable.value = true
        updateInfo.value = update

        if (showToast) {
          toast.info(t('updater.updateAvailable'), {
            description: t('updater.newVersion', { version: update.version }),
          })
        }

        return update
      }
      else {
        updateAvailable.value = false
        updateInfo.value = null
        if (showToast) {
          toast.success(t('updater.upToDate'))
        }
        return null
      }
    }
    catch (error) {
      console.error('Failed to check for updates:', error)
      updateError.value = error instanceof Error
        ? error.message
        : String(error)
      if (showToast) {
        toast.error(t('updater.checkFailed'), {
          description: error instanceof Error
            ? error.message
            : String(error),
        })
      }
      return null
    }
    finally {
      isChecking.value = false
    }
  }

  const downloadAndInstall = async () => {
    if (!hasDesktopShell || !updateInfo.value)
      return

    updateError.value = ''
    isDownloading.value = true
    downloadedBytes.value = 0
    contentLength.value = 0

    try {
      const freshUpdate = await check()
      if (!freshUpdate) {
        isDownloading.value = false
        return
      }
      updateInfo.value = freshUpdate
      await freshUpdate.downloadAndInstall((event: DownloadEvent) => {
        if (event.event === 'Started') {
          contentLength.value = event.data.contentLength ?? 0
        }
        else if (event.event === 'Progress') {
          downloadedBytes.value += event.data.chunkLength
        }
        else if (event.event === 'Finished') {
          isDownloading.value = false
          isInstalling.value = true
        }
      })
    }
    catch (error) {
      const message = error instanceof Error
        ? error.message
        : String(error)
      console.error('Update failed:', error)
      updateError.value = message
      isDownloading.value = false
      isInstalling.value = false
      downloadedBytes.value = 0
      contentLength.value = 0
      return
    }

    isRestarting.value = true
    isInstalling.value = false

    const relaunchTimeout = setTimeout(() => {
      isRestarting.value = false
    }, 30_000)

    try {
      await relaunch()
    }
    catch {
      clearTimeout(relaunchTimeout)
      isRestarting.value = false
      updateError.value = t('updater.relaunchFailed')
    }
  }

  const skipUpdate = () => {
    if (updateInfo.value) {
      skipVersion.value = updateInfo.value.version
    }
    updateAvailable.value = false
    isUpToDate.value = false
    updateInfo.value = null
    updateError.value = ''
    downloadedBytes.value = 0
    contentLength.value = 0
  }

  const dismissUpdate = () => {
    updateAvailable.value = false
    isUpToDate.value = false
    updateInfo.value = null
    updateError.value = ''
    downloadedBytes.value = 0
    contentLength.value = 0
  }

  const clearError = () => {
    updateError.value = ''
  }

  return {
    updateAvailable,
    updateInfo,
    isChecking,
    isUpToDate,
    isDownloading,
    isInstalling,
    isRestarting,
    downloadProgress,
    updateError,
    checkForUpdates,
    downloadAndInstall,
    skipUpdate,
    dismissUpdate,
    clearError,
  }
}
