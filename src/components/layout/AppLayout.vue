<script setup lang="ts">
import { useWindowSize } from '@vueuse/core'
import { computed, nextTick, onBeforeUnmount, onDeactivated, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { openUpgradeDialog } from '@/components/upgrade'
import { usePlatform } from '@/composables/usePlatform'
import { shouldReserveMacTrafficLightInset, useWindowControls } from '@/composables/useWindowControls'
import { hasDesktopShell, isMobile } from '@/mobile/platform'
import { useDataStudioStore } from '@/store/dataStudioStore'
import { useEntitlementStore } from '@/store/entitlementStore'
import { useTabStore } from '@/store/tabStore'
import AiAssistantSidebar from './AiAssistantSidebar.vue'
import AppMainBar from './AppMainBar.vue'
import AppSidebar from './AppSidebar.vue'
import AppUtilityButtons from './AppUtilityButtons.vue'
import AppUtilityPane from './AppUtilityPane.vue'
import LinuxResizeHandles from './LinuxResizeHandles.vue'
import TaskSidebar from './TaskSidebar.vue'

type SidePanel = 'ai' | 'tasks'

const NAV_RAIL_WIDTH = 52
const TITLE_BAR_HEIGHT = 40
const MAC_TRAFFIC_LIGHT_CLEARANCE = 36
const UTILITY_PANE_GAP = 4
const MIN_UTILITY_WIDTH = 320
const DEFAULT_UTILITY_WIDTH = 420
const MAX_UTILITY_WIDTH = 600
const COMPACT_WORKSPACE_WIDTH = 520
const CLOSE_TRANSITION_FALLBACK_MS = 320

const entitlementStore = useEntitlementStore()
const dataStudioStore = useDataStudioStore()
const tabStore = useTabStore()
const route = useRoute()
const { t } = useI18n()

const isDataStudioRoute = computed(() => route.name === 'data-studio')
const disableAiButton = computed(() => isDataStudioRoute.value)
const aiButtonDisabledReason = computed(() =>
  isDataStudioRoute.value
    ? t('aside.aiAssistantInDataStudio')
    : undefined,
)
const leadingTrack = computed<'open' | 'collapsed' | undefined>(() =>
  isDataStudioRoute.value && entitlementStore.isLocalUltimate
    ? (dataStudioStore.sidebarOpen
        ? 'open'
        : 'collapsed')
    : undefined,
)
const hasLeading = computed(() =>
  route.name === 'queries' && Boolean(tabStore.workspaceIds?.length),
)

const selectedPanel = ref<SidePanel | null>(null)
const activePanel = computed(() => selectedPanel.value === 'ai' && disableAiButton.value
  ? null
  : selectedPanel.value)
const renderedPanel = ref<SidePanel | null>(null)
const isResizingUtilityPane = ref(false)
const mainTrack = useTemplateRef<HTMLElement>('mainTrack')
const routeContent = useTemplateRef<HTMLElement>('routeContent')
const mainUtilityButtons = useTemplateRef<InstanceType<typeof AppUtilityButtons>>('mainUtilityButtons')
const paneUtilityButtons = useTemplateRef<InstanceType<typeof AppUtilityButtons>>('paneUtilityButtons')
const { width: windowWidth } = useWindowSize()
const requestedUtilityWidth = ref(DEFAULT_UTILITY_WIDTH)
const maxUtilityWidth = computed(() => {
  const availableWidth = windowWidth.value - NAV_RAIL_WIDTH - UTILITY_PANE_GAP - COMPACT_WORKSPACE_WIDTH
  return Math.min(MAX_UTILITY_WIDTH, Math.max(MIN_UTILITY_WIDTH, availableWidth))
})
const utilityWidth = computed(() => Math.min(requestedUtilityWidth.value, maxUtilityWidth.value))
const { isMac, platformReady } = usePlatform()
const { isFullscreen } = useWindowControls()
const reserveTrafficLights = computed(() =>
  hasDesktopShell && (!platformReady.value || shouldReserveMacTrafficLightInset(isMac.value, isFullscreen.value)),
)

const pageTitle = computed(() => typeof route.meta.titleKey === 'string'
  ? t(route.meta.titleKey)
  : undefined)
const paneTitle = computed(() => {
  const panel = activePanel.value ?? renderedPanel.value
  if (!panel)
    return undefined
  return t(panel === 'ai'
    ? 'aside.aiAssistant'
    : 'aside.tasks')
})
const paneResizeLabel = computed(() =>
  t((activePanel.value ?? renderedPanel.value ?? 'tasks') === 'ai'
    ? 'common.resize.assistant'
    : 'common.resize.tasks'),
)

let closeCleanupTimer: ReturnType<typeof setTimeout> | undefined
let routeFadeAnimation: Animation | undefined

const cancelRouteFade = () => {
  routeFadeAnimation?.cancel()
  routeFadeAnimation = undefined
}

const clearCloseTimer = () => {
  if (closeCleanupTimer !== undefined) {
    clearTimeout(closeCleanupTimer)
    closeCleanupTimer = undefined
  }
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

watch(() => route.name, (next, prev) => {
  if (!prev || next === prev)
    return
  cancelRouteFade()
  if (prefersReducedMotion())
    return
  const el = routeContent.value
  if (!el || typeof el.animate !== 'function')
    return
  const currentOpacity = Number.parseFloat(getComputedStyle(el).opacity)
  const minimum = isMobile ? 0 : 0.84
  const startOpacity = Number.isFinite(currentOpacity) && currentOpacity < 0.99
    ? Math.max(minimum, currentOpacity)
    : minimum
  routeFadeAnimation = el.animate(
    [
      { opacity: startOpacity },
      { opacity: 1 },
    ],
    { duration: 150, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
  )
  routeFadeAnimation.onfinish = () => {
    routeFadeAnimation = undefined
  }
}, { flush: 'post' })

watch(disableAiButton, (disabled) => {
  if (disabled && selectedPanel.value === 'ai')
    selectedPanel.value = null
})

watch(activePanel, (next) => {
  clearCloseTimer()
  if (next) {
    renderedPanel.value = next
    return
  }
  if (prefersReducedMotion()) {
    renderedPanel.value = null
    return
  }
  closeCleanupTimer = setTimeout(() => {
    closeCleanupTimer = undefined
    if (!activePanel.value)
      renderedPanel.value = null
  }, CLOSE_TRANSITION_FALLBACK_MS)
})

const handleTrackTransitionEnd = (event: TransitionEvent) => {
  if (event.target !== mainTrack.value || event.propertyName !== 'grid-template-columns')
    return
  if (!activePanel.value) {
    clearCloseTimer()
    renderedPanel.value = null
  }
}

const closePanel = () => {
  const panel = activePanel.value
  selectedPanel.value = null
  if (panel)
    void nextTick(() => mainUtilityButtons.value?.focus(panel))
}

const togglePanel = (panel: SidePanel) => {
  if (panel === 'ai') {
    if (disableAiButton.value)
      return
    if (activePanel.value !== 'ai' && !entitlementStore.isLocalUltimate) {
      openUpgradeDialog('ai')
      return
    }
  }
  if (activePanel.value === panel) {
    closePanel()
    return
  }
  const keyboardTrigger = typeof document !== 'undefined' && Boolean(document.activeElement?.matches?.(':focus-visible'))
  const openingFromClosed = activePanel.value === null
  selectedPanel.value = panel
  if (keyboardTrigger && openingFromClosed)
    void nextTick(() => paneUtilityButtons.value?.focus(panel))
}

onDeactivated(() => {
  clearCloseTimer()
  isResizingUtilityPane.value = false
  if (!activePanel.value)
    renderedPanel.value = null
})

onBeforeUnmount(() => {
  clearCloseTimer()
  cancelRouteFade()
})
</script>

<template>
  <div
    class="app-shell bg-chrome flex h-screen overflow-hidden"
    :class="{
      'app-shell--pane-open': Boolean(activePanel),
      'app-shell--leading-split': Boolean(leadingTrack),
      'app-shell--leading-collapsed': leadingTrack === 'collapsed',
    }"
    :style="{
      '--app-nav-rail-width': `${NAV_RAIL_WIDTH}px`,
      '--app-rail-top-inset': reserveTrafficLights ? `${TITLE_BAR_HEIGHT}px` : '0px',
      '--app-traffic-light-clearance': reserveTrafficLights ? `${MAC_TRAFFIC_LIGHT_CLEARANCE}px` : '0px',
      '--app-utility-pane-width': `${utilityWidth}px`,
      '--utility-gap': activePanel ? `${UTILITY_PANE_GAP}px` : '0px',
      '--utility-track': activePanel ? `${utilityWidth}px` : '0px',
    }"
  >
    <AppSidebar :hide-divider="leadingTrack === 'open'" />
    <div
      ref="mainTrack"
      class="app-main-track flex-1 min-h-0 min-w-0"
      :class="{ 'app-main-track--resizing': isResizingUtilityPane }"
      @transitionend="handleTrackTransitionEnd"
    >
      <main
        class="app-main flex flex-col min-h-0 min-w-0 relative overflow-hidden"
        :class="[
          leadingTrack === 'open'
            ? 'bg-chrome app-main--leading-open'
            : 'bg-background',
          { 'app-main--split': Boolean(leadingTrack) },
        ]"
      >
        <AppMainBar
          :page-title="pageTitle"
          :show-window-controls="hasDesktopShell && platformReady && !isMac"
          :leading-track="leadingTrack"
          :has-leading="hasLeading"
        >
          <template v-if="$slots.leading" #leading>
            <slot name="leading" />
          </template>
          <template v-if="$slots.title" #title>
            <slot name="title" />
          </template>
          <template v-if="$slots.actions" #actions>
            <slot name="actions" />
          </template>
          <template v-if="!activePanel" #utilities>
            <AppUtilityButtons
              ref="mainUtilityButtons"
              :active-panel="activePanel"
              :disable-ai-button="disableAiButton"
              :ai-button-disabled-reason="aiButtonDisabledReason"
              @toggle="togglePanel"
            />
          </template>
        </AppMainBar>
        <div ref="routeContent" class="flex-1 min-h-0 overflow-auto">
          <slot />
        </div>
      </main>
      <AppUtilityPane
        v-model="requestedUtilityWidth"
        :open="Boolean(activePanel)"
        :title="paneTitle"
        :resize-label="paneResizeLabel"
        :min-width="MIN_UTILITY_WIDTH"
        :max-width="maxUtilityWidth"
        :default-width="DEFAULT_UTILITY_WIDTH"
        @close="closePanel"
        @resizing="isResizingUtilityPane = $event"
      >
        <template v-if="activePanel" #utilities>
          <AppUtilityButtons
            ref="paneUtilityButtons"
            :active-panel="activePanel"
            :disable-ai-button="disableAiButton"
            :ai-button-disabled-reason="aiButtonDisabledReason"
            @toggle="togglePanel"
          />
        </template>
        <Transition name="pane-swap" mode="out-in">
          <AiAssistantSidebar v-if="renderedPanel === 'ai'" key="ai" />
          <TaskSidebar v-else-if="renderedPanel === 'tasks'" key="tasks" @close="closePanel" />
        </Transition>
      </AppUtilityPane>
    </div>
    <LinuxResizeHandles />
  </div>
</template>

<style scoped>
.app-shell {
  --workspace-divider: hsl(var(--border));
  --utility-pane-motion: 280ms cubic-bezier(0.32, 0, 0.24, 1);
}

.app-shell--pane-open {
  --utility-pane-motion: 320ms cubic-bezier(0.32, 0, 0.24, 1);
}

.app-shell--leading-split {
  --conversation-sidebar-width: 232px;
  --workspace-sidebar-width: var(--conversation-sidebar-width);
  --workspace-sidebar-motion: 320ms cubic-bezier(0.32, 0, 0.24, 1);
  --app-leading-min-width: calc(max(8px, var(--app-traffic-light-clearance, 0px)) + 146px);
  --app-leading-track: max(var(--workspace-sidebar-width), var(--app-leading-min-width));
  --app-leading-motion: var(--workspace-sidebar-motion);
}

.app-shell--leading-collapsed {
  --workspace-sidebar-width: 0px;
  --workspace-sidebar-motion: 280ms cubic-bezier(0.32, 0, 0.24, 1);
}

.app-main-track {
  display: grid;
  grid-template-columns: minmax(0, 1fr) var(--utility-gap) var(--utility-track);
  grid-template-rows: minmax(0, 1fr);
  transition: grid-template-columns var(--utility-pane-motion);
}

.app-main-track--resizing {
  transition: none;
}

.app-main {
  grid-column: 1;
  border-radius: var(--radius);
}

.app-main--split {
  transition:
    background-color var(--app-leading-motion, 0ms),
    border-radius var(--app-leading-motion, 0ms);
}

.app-main--leading-open {
  border-top-left-radius: 0;
  border-bottom-left-radius: 0;
}

.app-main::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  border-right: 0.5px solid var(--workspace-divider);
  pointer-events: none;
  opacity: 0;
  transition: opacity var(--utility-pane-motion);
}

.app-shell--pane-open .app-main::after {
  opacity: 1;
}

@supports not (border-width: 0.5px) {
  .app-main::after {
    border-right-width: 1px;
  }
}

.pane-swap-enter-active {
  transition: opacity 130ms var(--motion-ease-out);
}

.pane-swap-leave-active {
  transition: opacity 90ms ease-in;
}

.pane-swap-enter-from,
.pane-swap-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .app-shell,
  .app-shell--pane-open {
    --utility-pane-motion: 0ms;
  }

  .app-shell--leading-split,
  .app-shell--leading-collapsed {
    --workspace-sidebar-motion: 0ms;
  }

  .pane-swap-enter-active,
  .pane-swap-leave-active {
    transition: none;
  }
}
</style>
