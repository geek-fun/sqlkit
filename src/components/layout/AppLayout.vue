<script setup lang="ts">
import { ref } from 'vue'
import { openUpgradeDialog } from '@/components/upgrade'
import { useEntitlementStore } from '@/store/entitlementStore'
import AiAssistantSidebar from './AiAssistantSidebar.vue'
import AppHeader from './AppHeader.vue'
import AppSidebar from './AppSidebar.vue'
import TaskSidebar from './TaskSidebar.vue'

const props = defineProps<{
  hideAiButton?: boolean
}>()

type SidePanel = 'none' | 'ai' | 'tasks'

const sidePanel = ref<SidePanel>('none')

const entitlementStore = useEntitlementStore()

function toggleAi() {
  if (sidePanel.value !== 'ai' && !entitlementStore.isLocalUltimate) {
    openUpgradeDialog('ai')
    return
  }
  sidePanel.value = sidePanel.value === 'ai'
    ? 'none'
    : 'ai'
}

function toggleTaskManager() {
  sidePanel.value = sidePanel.value === 'tasks'
    ? 'none'
    : 'tasks'
}
</script>

<template>
  <div class="flex flex-col h-screen overflow-hidden">
    <AppHeader
      :hide-ai-button="props.hideAiButton ?? false"
      @toggle-ai="toggleAi"
      @toggle-task-manager="toggleTaskManager"
    >
      <slot v-if="$slots.header" name="header" />
    </AppHeader>
    <div class="flex flex-1 min-h-0">
      <AppSidebar />
      <main class="flex flex-1 min-w-0 overflow-hidden">
        <div class="flex-1 overflow-auto">
          <slot />
        </div>
        <AiAssistantSidebar
          v-if="sidePanel === 'ai'"
          @close="sidePanel = 'none'"
        />
        <TaskSidebar
          v-if="sidePanel === 'tasks'"
          @close="sidePanel = 'none'"
        />
      </main>
    </div>
  </div>
</template>
