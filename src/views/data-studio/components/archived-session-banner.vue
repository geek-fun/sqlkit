<script setup lang="ts">
import { useIntervalFn, useTimestamp } from '@vueuse/core'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { getArchiveRemainingDays } from '@/common'
import { Button } from '@/components/ui/button'
import { toast } from '@/composables/useNotifications'
import { useAppStore } from '@/store'
import { useDataStudioStore } from '@/store/dataStudioStore'

const props = defineProps<{ sessionId: string, archivedAt: number }>()
const { t } = useI18n()
const store = useDataStudioStore()
const appStore = useAppStore()
const now = useTimestamp({
  scheduler: callback => useIntervalFn(callback, 60_000),
})
const busy = ref(false)
const days = computed(() => getArchiveRemainingDays(
  props.archivedAt,
  appStore.llmSettings.chat.archiveRetentionDays,
  now.value,
))
const expiry = computed(() => days.value == null
  ? ''
  : days.value === 0
    ? t('dataStudio.history.deletesToday')
    : t('dataStudio.history.deletesInDays', days.value, {
        named: { days: days.value },
      }))

const unarchive = async () => {
  busy.value = true
  try {
    await store.unarchiveSession(props.sessionId)
  }
  catch (error) {
    toast.error(t('dataStudio.history.updateFailed'), {
      description: String(error),
    })
  }
  finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="text-body px-3 py-2 border-b bg-chrome flex shrink-0 gap-2 items-center justify-between">
    <div role="status" class="flex flex-wrap gap-x-2 gap-y-0.5 items-center">
      <span aria-hidden="true" class="i-lucide-archive text-muted-foreground h-4 w-4" />
      <span>{{ t('dataStudio.history.archivedBanner') }}</span>
      <span v-if="expiry" class="text-caption text-muted-foreground">{{ expiry }}</span>
    </div>
    <Button variant="outline" size="sm" class="shrink-0" :disabled="busy" @click="unarchive">
      {{ t('dataStudio.history.unarchive') }}
    </Button>
  </div>
</template>
