<script setup lang="ts">
import { computed, ref } from 'vue'
import { openUpgradeDialog } from '@/components/upgrade'
import { usePlatform } from '@/composables/usePlatform'
import { shouldReserveMacTrafficLightInset, useWindowControls } from '@/composables/useWindowControls'
import { useEntitlementStore } from '@/store/entitlementStore'
import AiAssistantSidebar from './AiAssistantSidebar.vue'
import AppHeader from './AppHeader.vue'
import AppSidebar from './AppSidebar.vue'
import TaskSidebar from './TaskSidebar.vue'

const props = defineProps<{
  disableAiButton?: boolean
  aiButtonDisabledReason?: string
  workspaceHeader?: boolean
}>()

type SidePanel = 'none' | 'ai' | 'tasks'

const sidePanel = ref<SidePanel>('none')
const { isMac, platformReady } = usePlatform()
const { isFullscreen } = useWindowControls()
const reserveTrafficLights = computed(() =>
  !platformReady.value || shouldReserveMacTrafficLightInset(isMac.value, isFullscreen.value),
)
const navRailWidth = computed(() => reserveTrafficLights.value ? '80px' : '3.5rem')

const entitlementStore = useEntitlementStore()

const toggleAi = () => {
  if (props.disableAiButton)
    return
  if (sidePanel.value !== 'ai' && !entitlementStore.isLocalUltimate) {
    openUpgradeDialog('ai')
    return
  }
  sidePanel.value = sidePanel.value === 'ai'
    ? 'none'
    : 'ai'
}

const toggleTaskManager = () => {
  sidePanel.value = sidePanel.value === 'tasks'
    ? 'none'
    : 'tasks'
}
</script>

<template>
  <div class="flex flex-col h-screen overflow-hidden" :style="{ '--app-nav-rail-width': navRailWidth }">
    <AppHeader
      :disable-ai-button="props.disableAiButton ?? false"
      :ai-button-disabled-reason="props.aiButtonDisabledReason"
      :workspace-header="props.workspaceHeader"
      :is-mac="isMac"
      :reserve-traffic-lights="reserveTrafficLights"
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
          v-if="sidePanel === 'ai' && !props.disableAiButton"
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
