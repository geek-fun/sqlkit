<script setup lang="ts">
import { openUrl } from '@tauri-apps/plugin-opener'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { UPGRADE_URL } from '@/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { openPlan } from '@/mobile/account'
import { isMobile } from '@/mobile/platform'
import { classifyDuckDbFailure } from '@/utils/duckdbErrors'

const { t } = useI18n()

const showModal = ref(false)
const connectionName = ref('')
const errorMessage = ref('')
const errorHint = ref('')
const warningMessage = ref('')
const cancelCallback = ref<(() => void) | null>(null)
const retryCallback = ref<(() => void) | null>(null)
const failureHint = computed(() => classifyDuckDbFailure(errorMessage.value))

function show(name: string, onCancel: () => void, onRetry: () => void, warning = '') {
  connectionName.value = name
  cancelCallback.value = onCancel
  retryCallback.value = onRetry
  errorMessage.value = ''
  errorHint.value = ''
  warningMessage.value = warning
  showModal.value = true
}

function hide() {
  showModal.value = false
  connectionName.value = ''
  errorMessage.value = ''
  errorHint.value = ''
  warningMessage.value = ''
  cancelCallback.value = null
  retryCallback.value = null
}

function showError(error: string, hint = '') {
  errorMessage.value = error
  errorHint.value = hint
}

function openUpgrade() {
  void openPlan(() => openUrl(UPGRADE_URL))
}

function handleDialogOpenChange(open: boolean) {
  if (!open) {
    handleCancel()
  }
}

function handleCancel() {
  if (cancelCallback.value && !errorMessage.value) {
    cancelCallback.value()
  }
  errorMessage.value = ''
  errorHint.value = ''
  hide()
}

function handleRetry() {
  errorMessage.value = ''
  errorHint.value = ''
  if (retryCallback.value) {
    retryCallback.value()
  }
}

/**
 * Update the non-fatal warning while the modal is already visible — lets the
 *  caller show the modal FIRST (instant click feedback) and resolve async
 *  diagnostics (e.g. the system-proxy probe) afterwards.
 */
function setWarning(warning: string | null) {
  warningMessage.value = warning ?? ''
}

defineExpose({
  show,
  hide,
  showError,
  setWarning,
})
</script>

<template>
  <Dialog :open="showModal" @update:open="handleDialogOpenChange">
    <DialogContent
      class="sm:max-w-[500px]"
      @interact-outside="(e) => e.preventDefault()"
      @escape-key-down="(e) => e.preventDefault()"
    >
      <DialogTitle class="sr-only">
        {{ t('components.connectingModal.connecting', { name: connectionName }) }}
      </DialogTitle>

      <div class="py-4 flex flex-col gap-4 items-center">
        <div
          v-if="errorMessage"
          class="text-sm text-destructive-text p-4 rounded-md bg-destructive/10 w-full"
        >
          <div class="flex gap-3 items-start">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              class="mt-0.5 flex-shrink-0 h-5 w-5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="12" x2="12" y1="8" y2="12" />
              <line x1="12" x2="12.01" y1="16" y2="16" />
            </svg>
            <div class="flex-1">
              <p class="font-medium">
                {{ t('components.connectingModal.connectionError') }}
              </p>
              <p class="mt-1 opacity-90">
                {{ errorMessage }}
              </p>
              <p v-if="failureHint" class="text-xs mt-2 opacity-90">
                {{ t(failureHint.messageKey) }}
              </p>
            </div>
            <button
              class="opacity-70 transition-opacity hover:opacity-100"
              @click="errorMessage = ''"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                class="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
            </button>
          </div>
        </div>

        <div
          v-if="errorMessage && errorHint"
          class="text-sm text-amber-700 p-4 border border-amber-500/40 rounded-md bg-amber-500/10 w-full dark:text-amber-400"
        >
          <div class="flex gap-3 items-start">
            <span class="i-carbon-warning mt-0.5 flex-shrink-0 h-5 w-5" />
            <div class="flex-1">
              <p class="opacity-90">
                {{ errorHint }}
              </p>
              <Button size="sm" class="mt-3" @click="openUpgrade">
                {{ t(isMobile ? 'mobileAccount.manage' : 'plan.upgrade.cta') }}
              </Button>
            </div>
          </div>
        </div>

        <div v-if="!errorMessage" class="py-4">
          <Spinner size="lg" />
        </div>

        <p class="text-lg font-medium text-center">
          {{ t('components.connectingModal.connecting', { name: connectionName }) }}
        </p>

        <p v-if="!errorMessage" class="text-sm text-muted-foreground text-center">
          {{ t('components.connectingModal.connectingSubtext') }}
        </p>

        <!-- Non-fatal heads-up while connecting, e.g. system proxy opted in but
             no longer detected — the tunnel falls back to a direct connection -->
        <p
          v-if="!errorMessage && warningMessage"
          class="text-xs text-amber-600 text-center max-w-[400px] dark:text-amber-400"
        >
          {{ warningMessage }}
        </p>
      </div>

      <div class="pt-4 border-t flex gap-3 justify-end">
        <Button v-if="errorMessage" @click="handleRetry">
          {{ t('common.buttons.retry') }}
        </Button>
        <Button :variant="errorMessage ? 'outline' : 'secondary'" @click="handleCancel">
          {{ t('common.buttons.cancel') }}
        </Button>
      </div>
    </DialogContent>
  </Dialog>
</template>
