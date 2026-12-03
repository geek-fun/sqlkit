<script setup lang="ts">
import { useWindowSize } from '@vueuse/core'
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { ResizeHandle } from '@/components/ui/resize-handle'
import { openUpgradeDialog } from '@/components/upgrade'
import { usePlatform } from '@/composables/usePlatform'
import { shouldReserveMacTrafficLightInset, useWindowControls } from '@/composables/useWindowControls'
import { useEntitlementStore } from '@/store/entitlementStore'
import AiAssistantSidebar from './AiAssistantSidebar.vue'
import AppHeader from './AppHeader.vue'
import AppSidebar from './AppSidebar.vue'
import AppUtilityButtons from './AppUtilityButtons.vue'
import TaskSidebar from './TaskSidebar.vue'

const props = defineProps<{
  disableAiButton?: boolean
  aiButtonDisabledReason?: string
  workspaceHeader?: boolean
  workspaceSidebarOpen?: boolean
}>()

type SidePanel = 'ai' | 'tasks'

const NAV_RAIL_WIDTH = 52
const UTILITY_PANE_GAP = 4
const MIN_UTILITY_WIDTH = 320
const DEFAULT_UTILITY_WIDTH = 420
const MAX_UTILITY_WIDTH = 600
const COMPACT_WORKSPACE_WIDTH = 520

const selectedPanel = ref<SidePanel | null>(null)
const activePanel = computed(() => selectedPanel.value === 'ai' && props.disableAiButton
  ? null
  : selectedPanel.value)
const utilityButtons = useTemplateRef<InstanceType<typeof AppUtilityButtons>>('utilityButtons')
const { width: windowWidth } = useWindowSize()
const requestedUtilityWidth = ref(DEFAULT_UTILITY_WIDTH)
const maxUtilityWidth = computed(() => {
  const availableWidth = windowWidth.value - NAV_RAIL_WIDTH - UTILITY_PANE_GAP - COMPACT_WORKSPACE_WIDTH
  return Math.min(MAX_UTILITY_WIDTH, Math.max(MIN_UTILITY_WIDTH, availableWidth))
})
const utilityWidth = computed(() => Math.min(requestedUtilityWidth.value, maxUtilityWidth.value))
const utilityInset = computed(() => activePanel.value
  ? UTILITY_PANE_GAP + utilityWidth.value
  : 0)
const { isMac, platformReady } = usePlatform()
const { isFullscreen } = useWindowControls()
const reserveTrafficLights = computed(() =>
  !platformReady.value || shouldReserveMacTrafficLightInset(isMac.value, isFullscreen.value),
)

const entitlementStore = useEntitlementStore()
const route = useRoute()
const { t } = useI18n()
const pageTitle = computed(() => typeof route.meta.titleKey === 'string'
  ? t(route.meta.titleKey)
  : undefined)

function togglePanel(panel: SidePanel): void {
  if (panel === 'ai') {
    if (props.disableAiButton)
      return
    if (activePanel.value !== 'ai' && !entitlementStore.isLocalUltimate) {
      openUpgradeDialog('ai')
      return
    }
  }
  selectedPanel.value = activePanel.value === panel
    ? null
    : panel
}

function closePanel(): void {
  const panel = activePanel.value
  selectedPanel.value = null
  if (panel)
    void nextTick(() => utilityButtons.value?.focus(panel))
}
</script>

<template>
  <div
    class="app-layout bg-chrome flex flex-col h-screen overflow-hidden"
    :style="{
      '--app-nav-rail-width': `${NAV_RAIL_WIDTH}px`,
      '--app-utility-inset': `${utilityInset}px`,
      '--app-utility-gap': `${UTILITY_PANE_GAP}px`,
      '--window-leading-inset': reserveTrafficLights ? '80px' : 'var(--app-nav-rail-width)',
    }"
  >
    <AppHeader
      :workspace-header="props.workspaceHeader"
      :workspace-sidebar-open="props.workspaceSidebarOpen"
      :show-window-controls="platformReady && !isMac"
      :page-title="pageTitle"
      :pane-title="activePanel ? t(activePanel === 'ai' ? 'aside.aiAssistant' : 'aside.tasks') : undefined"
      @close-pane="closePanel"
    >
      <slot v-if="$slots.header" name="header" />
      <template v-if="$slots.headerActions" #actions>
        <slot name="headerActions" />
      </template>
      <template v-if="$slots.workspaceTitle" #workspaceTitle>
        <slot name="workspaceTitle" />
      </template>
      <template #utilities>
        <AppUtilityButtons
          ref="utilityButtons"
          :active-panel="activePanel"
          :disable-ai-button="props.disableAiButton"
          :ai-button-disabled-reason="props.aiButtonDisabledReason"
          @toggle="togglePanel"
        />
      </template>
    </AppHeader>
    <div class="flex flex-1 min-h-0">
      <AppSidebar />
      <main
        class="main-workspace flex flex-1 min-w-0 overflow-hidden"
        :class="{
          'app-workspace-pane': !$slots.workspaceTitle,
          'app-workspace-pane--below-title': !$slots.workspaceTitle && !workspaceHeader,
        }"
      >
        <div class="flex-1 overflow-auto">
          <slot />
        </div>
      </main>
      <aside
        v-if="activePanel"
        id="app-utility-pane"
        class="app-utility-pane shrink-0 min-h-0 relative"
        :aria-label="activePanel === 'ai' ? t('aside.aiAssistant') : t('aside.tasks')"
        :style="{ width: `${utilityWidth}px` }"
      >
        <ResizeHandle
          v-model="requestedUtilityWidth"
          :label="t(activePanel === 'ai' ? 'common.resize.assistant' : 'common.resize.tasks')"
          grow="left"
          :min="MIN_UTILITY_WIDTH"
          :max="maxUtilityWidth"
          :initial="DEFAULT_UTILITY_WIDTH"
          class="inset-y-0 left-0 absolute z-30"
        />
        <div class="rounded-[inherit] h-full overflow-hidden">
          <AiAssistantSidebar v-if="activePanel === 'ai'" />
          <TaskSidebar v-else @close="closePanel" />
        </div>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.app-layout {
  --workspace-divider: hsl(var(--border) / 0.6);
}

.main-workspace {
  border-right: 1px solid var(--workspace-divider);
}

.app-utility-pane {
  margin-inline-start: var(--app-utility-gap);
  border: 1px solid var(--workspace-divider);
  border-radius: var(--radius);
  background-color: hsl(var(--background));
}

.app-workspace-pane {
  border-left: 1px solid var(--workspace-divider);
  border-radius: var(--radius);
  background-color: hsl(var(--background));
}

.app-workspace-pane--below-title {
  border-top: 1px solid var(--workspace-divider);
}
</style>
