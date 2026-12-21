<script setup lang="ts">
import type { HistoryEntry } from '@/store/historyStore'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import HistoryView from '@/components/HistoryView.vue'
import { toast } from '@/composables/useNotifications'
import { useConnectionStore, useTabStore } from '@/store'

const { t } = useI18n()
const router = useRouter()
const tabStore = useTabStore()
const connectionStore = useConnectionStore()

async function handleRerun(entry: HistoryEntry) {
  let connectionId = entry.connectionId
  if (!connectionStore.getConnectionById(connectionId)) {
    connectionId = connectionStore.activeConnectionId || ''
  }
  if (!connectionId) {
    await router.push('/queries')
    return
  }
  const database = entry.database
  const tab = tabStore.createTab(connectionId, database)
  tabStore.updateTabContent(tab.id, entry.sql)
  const createdTab = tabStore.tabs.find(t => t.id === tab.id)
  if (createdTab)
    createdTab.hasUnsavedChanges = false
  await router.push({
    name: 'queries',
    query: { connectionId },
  })
}
</script>

<template>
  <HistoryView @rerun="handleRerun" @cleared="toast.success(t('pages.history.notifications.cleared'))" @deleted="toast.success(t('pages.history.notifications.deleted'))" />
</template>
