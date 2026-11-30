<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { resolveSessionDisplayTitle } from '@/common'
import { DestructiveConfirmDialog } from '@/components/ui/destructive-confirm-dialog'
import { useDataStudioStore } from '@/store/dataStudioStore'

const sessionId = defineModel<string | undefined>({ required: true })
const { t } = useI18n()
const store = useDataStudioStore()
const busy = ref(false)
const errorMessage = ref('')
watch(sessionId, () => {
  errorMessage.value = ''
})
const session = computed(() => store.sessions.find(s => s.id === sessionId.value))
const title = computed(() => session.value
  ? resolveSessionDisplayTitle(session.value, t('dataStudio.history.newChat'))
  : '')

const confirm = async () => {
  if (!sessionId.value || busy.value)
    return
  busy.value = true
  errorMessage.value = ''
  try {
    await store.removeSession(sessionId.value)
    sessionId.value = undefined
  }
  catch (error) {
    errorMessage.value = error instanceof Error
      ? error.message
      : String(error)
  }
  finally {
    busy.value = false
  }
}
</script>

<template>
  <DestructiveConfirmDialog
    :open="Boolean(session)"
    :title="t('dataStudio.history.deleteConfirmTitle')"
    :message="t('dataStudio.history.deleteConfirmMessage', { title })"
    :confirm-label="t('dataStudio.history.delete')"
    :cancel-label="t('common.buttons.cancel')"
    :loading="busy"
    keep-open-on-confirm
    @update:open="open => !open && !busy && (sessionId = undefined)"
    @confirm="confirm"
  >
    <p v-if="errorMessage" class="text-body text-destructive-text break-words" role="alert">
      {{ errorMessage }}
    </p>
  </DestructiveConfirmDialog>
</template>
