<script setup lang="ts">
import type { DatabaseType } from '@/store/connectionStore'
import { useResizeObserver, useScroll } from '@vueuse/core'
import { computed, nextTick, onActivated, ref, watch } from 'vue'
import DbTypeIcon from '@/components/database-browser/DbTypeIcon.vue'
import { Button } from '@/components/ui/button'
import { useLiquidIndicator } from '@/composables/useLiquidIndicator'
import { dragRegion } from '@/mobile/platform'

const props = withDefaults(defineProps<{
  connections: {
    id: string
    connection: { name: string, type: DatabaseType }
    connected: boolean
    statusLabel: string
    detail?: string
    danger?: boolean
    busy?: boolean
  }[]
  touch?: boolean
  activeId: string | null
  defaultLeadWidth?: number
}>(), {
  defaultLeadWidth: 250,
})

const emit = defineEmits<{
  select: [id: string]
  close: [id: string]
}>()

const connections = computed(() => props.connections)
const rail = ref<HTMLElement>()
const viewport = ref<HTMLElement>()
const tabList = ref<HTMLElement>()
const hasOverflow = ref(false)
const { arrivedState, measure } = useScroll(viewport)
const isFirstActive = computed(() => props.activeId === props.connections[0]?.id)

const {
  visible: tabIndicatorVisible,
  isMoving: tabIndicatorMoving,
  indicatorStyle: tabIndicatorStyle,
  sync: syncTabIndicator,
} = useLiquidIndicator({
  containerRef: tabList,
  getActiveElement: () => tabList.value?.querySelector<HTMLElement>('.workspace-tab--active') ?? null,
  watchSources: [
    () => props.activeId,
    () => props.connections.map(c => c.id).join(','),
  ],
})

const tabId = (id: string) => `connection-workspace-${id}`
const activeButton = () => tabList.value?.querySelector<HTMLButtonElement>('[aria-selected="true"]')

const revealActive = () => {
  const view = viewport.value
  const active = activeButton()?.parentElement
  if (!view || !active)
    return

  const bounds = view.getBoundingClientRect()
  const tab = active.getBoundingClientRect()
  const offset = tab.left < bounds.left
    ? tab.left - bounds.left
    : Math.max(0, tab.right - bounds.right)
  if (Math.abs(offset) > 1)
    view.scrollLeft += offset
}

const focusActive = () => {
  revealActive()
  activeButton()?.focus({ preventScroll: true })
}

const updateOverflow = () => {
  if (!rail.value || !tabList.value)
    return

  hasOverflow.value = tabList.value.scrollWidth > rail.value.clientWidth
  revealActive()
  measure()
  syncTabIndicator({ immediate: !tabIndicatorMoving.value })
}

useResizeObserver([rail, viewport, tabList], updateOverflow)

onActivated(() => {
  void nextTick(updateOverflow)
})

watch([
  () => props.activeId,
  viewport,
  hasOverflow,
], revealActive, { flush: 'post' })

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

const scrollTabs = (direction: -1 | 1) => {
  const view = viewport.value
  if (!view)
    return
  if (typeof view.scrollBy === 'function') {
    view.scrollBy({
      left: direction * view.clientWidth,
      behavior: prefersReducedMotion()
        ? 'auto'
        : 'smooth',
    })
  }
  else {
    view.scrollLeft += direction * view.clientWidth
  }
}

const handleWheel = (event: WheelEvent) => {
  const view = viewport.value
  if (!view || !hasOverflow.value || event.ctrlKey || event.shiftKey)
    return

  const mode = event.deltaMode
  if (Math.abs(event.deltaX) >= Math.abs(event.deltaY))
    return

  const scale = mode === WheelEvent.DOM_DELTA_LINE
    ? 16
    : mode === WheelEvent.DOM_DELTA_PAGE
      ? view.clientWidth
      : 1
  event.preventDefault()
  view.scrollLeft += event.deltaY * scale
}

const handleKeys = async (event: KeyboardEvent, index: number) => {
  if (props.touch && event.key === 'Delete') {
    event.preventDefault()
    emit('close', connections.value[index].id)
    return
  }
  const last = connections.value.length - 1
  const offsets: Record<string, number> = {
    ArrowLeft: index === 0
      ? last
      : index - 1,
    ArrowRight: index === last
      ? 0
      : index + 1,
    Home: 0,
    End: last,
  }
  const next = connections.value[offsets[event.key]]
  if (!next)
    return
  event.preventDefault()
  emit('select', next.id)
  await nextTick()
  focusActive()
}

defineExpose({ focusActive })
</script>

<template>
  <div
    v-if="connections.length"
    ref="rail"
    class="workspace-rail flex flex-1 h-full min-w-0 items-center relative"
    :style="{ '--workspace-sidebar-width': `${defaultLeadWidth}px` }"
    :data-tauri-drag-region="touch ? undefined : dragRegion"
  >
    <div
      v-if="!touch" class="workspace-leading-cap pointer-events-none absolute z-0"
      :class="{ 'workspace-leading-cap--on': isFirstActive }"
      aria-hidden="true"
    />
    <div
      ref="viewport"
      class="workspace-strip h-full min-w-0 overflow-x-auto overflow-y-hidden"
      @wheel="handleWheel"
    >
      <div
        id="connection-workspace-tabs"
        ref="tabList"
        role="tablist"
        :aria-label="$t('pages.queries.workspace.tabs')"
        class="flex h-full w-max items-center relative"
        :class="{ 'workspace-tabs--gliding': tabIndicatorMoving }"
      >
        <div
          v-for="({ id, connection, connected, statusLabel, detail, danger, busy }, index) in connections"
          :key="id"
          role="presentation"
          class="group workspace-tab rounded-t-lg flex shrink-0 items-center self-end relative z-10"
          :class="{
            'workspace-tab--active text-foreground pb-1 bg-chrome h-9': activeId === id,
            'workspace-tab--lead': activeId === id && index === 0,
            'workspace-tab--inactive text-muted-foreground transition-[background-color,color] duration-150 ease-out hover:bg-foreground/[0.055] hover:text-foreground motion-reduce:transition-none': activeId !== id,
          }"
        >
          <button
            :id="tabId(id)"
            type="button"
            role="tab"
            :aria-selected="activeId === id"
            :aria-controls="activeId === id ? 'query-workspace' : undefined"
            :tabindex="activeId === id ? 0 : -1"
            :title="`${connection.name} · ${statusLabel}`"
            :aria-description="statusLabel" :aria-label="touch ? connection.name : undefined" :aria-busy="busy"
            class="ui-pressable text-body pl-2.5 pr-1 rounded-md flex flex-1 gap-1.5 h-full min-w-0 cursor-pointer items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            :class="{ 'font-medium': activeId === id }"
            @click="emit('select', id)"
            @keydown="handleKeys($event, index)"
          >
            <span v-if="busy" class="i-lucide-loader-circle h-4 w-4 animate-spin" />
            <DbTypeIcon v-else :type="connection.type" :size="14" class="shrink-0 transition-[filter] duration-150 motion-reduce:transition-none" :class="{ grayscale: !connected }" aria-hidden="true" />
            <span v-if="detail" class="text-left min-w-0">
              <strong class="block truncate">{{ connection.name }}</strong>
              <small class="truncate" :class="{ danger }">{{ detail }}</small>
            </span>
            <span v-else class="workspace-tab-label min-w-0" :data-label="connection.name">
              <span class="truncate">{{ connection.name }}</span>
            </span>
          </button>
          <Button
            variant="ghost"
            size="icon-xs"
            class="workspace-tab-close mr-1 shrink-0 transition-opacity duration-150 focus-visible:opacity-100 group-hover:opacity-100 motion-reduce:transition-none"
            :class="touch || activeId === id ? '' : 'opacity-0'"
            :aria-label="$t('pages.queries.workspace.close', { name: connection.name })"
            :title="$t('pages.queries.workspace.close', { name: connection.name })"
            @click="emit('close', id)"
          >
            <span class="i-lucide-x h-3.5 w-3.5" />
          </Button>
        </div>
        <span
          v-show="tabIndicatorMoving && tabIndicatorVisible"
          aria-hidden="true"
          class="workspace-liquid-tab pointer-events-none left-0 top-0 absolute z-0"
          :class="{ 'workspace-liquid-tab--lead': isFirstActive }"
          :style="tabIndicatorStyle"
        />
      </div>
    </div>
    <div v-if="hasOverflow && !touch" class="workspace-scroll-controls pl-1.5 flex shrink-0 items-center">
      <Button
        variant="ghost"
        size="icon-xs"
        :disabled="arrivedState.left"
        :aria-label="$t('pages.queries.workspace.scrollLeft')"
        :title="$t('pages.queries.workspace.scrollLeft')"
        aria-controls="connection-workspace-tabs"
        @click="scrollTabs(-1)"
      >
        <span class="i-lucide-chevron-left h-3.5 w-3.5" aria-hidden="true" />
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        :disabled="arrivedState.right"
        :aria-label="$t('pages.queries.workspace.scrollRight')"
        :title="$t('pages.queries.workspace.scrollRight')"
        aria-controls="connection-workspace-tabs"
        @click="scrollTabs(1)"
      >
        <span class="i-lucide-chevron-right h-3.5 w-3.5" aria-hidden="true" />
      </Button>
    </div>
  </div>
</template>

<style scoped>
.workspace-tab--active {
  border-top: 0.5px solid var(--workspace-divider);
  border-left: 0.5px solid var(--workspace-divider);
  border-right: 0.5px solid var(--workspace-divider);
}

.workspace-tabs--gliding .workspace-tab--active {
  background-color: transparent;
  border-color: transparent;
}

.workspace-liquid-tab {
  box-sizing: border-box;
  border-top: 0.5px solid var(--workspace-divider);
  border-left: 0.5px solid var(--workspace-divider);
  border-right: 0.5px solid var(--workspace-divider);
  border-top-left-radius: var(--radius);
  border-top-right-radius: var(--radius);
  background-color: hsl(var(--chrome));
  box-shadow: var(--liquid-sheen);
  transform-origin: center center;
  will-change: transform, width, height;
}

.workspace-liquid-tab--lead {
  border-left-width: 0;
  border-top-left-radius: 0;
}

/* Stops one hairline above the bottom so hover fills flush down to the title
   hairline without painting over it, while matching padding keeps icon/label
   geometry stationary on both 1x (1px snapped) and 2x+ (0.5px) displays. */
.workspace-tab--inactive {
  position: relative;
  height: calc(2.25rem - var(--workspace-tab-inset));
  margin-bottom: var(--workspace-tab-inset);
  padding: var(--workspace-tab-inset) var(--workspace-tab-inset) calc(0.25rem - var(--workspace-tab-inset));
}

.workspace-tab--inactive + .workspace-tab--inactive::before {
  content: '';
  position: absolute;
  left: 0;
  top: 50%;
  height: 14px;
  transform: translateY(calc(-50% - 2px));
  border-left: 0.5px solid hsl(var(--border) / 0.7);
  pointer-events: none;
  transition: opacity 150ms ease-out;
}

.workspace-tab--inactive:hover::before,
.workspace-tab--inactive:hover + .workspace-tab--inactive::before,
.workspace-tab--inactive:focus-within::before,
.workspace-tab--inactive:focus-within + .workspace-tab--inactive::before {
  opacity: 0;
}

/* Extends the selected first tab across the title bar's leading clearance so the
   traffic-light area and the tab read as one continuous block. The tab drops its
   own left border and rounding there; matching left padding keeps the label offset
   identical to the bordered state. Fades in step with the tab's own background
   transition. */
.workspace-tab--lead {
  border-left-width: 0;
  padding-left: var(--workspace-tab-inset);
  border-top-left-radius: 0;
}

.workspace-leading-cap {
  right: 100%;
  bottom: 0;
  z-index: 1;
  width: max(8px, var(--app-traffic-light-clearance, 0px));
  height: 2.25rem;
  box-sizing: border-box;
  background-color: hsl(var(--chrome));
  border-top: 0.5px solid var(--workspace-divider);
  opacity: 0;
  transition: opacity 150ms ease-out;
}

.workspace-leading-cap--on {
  opacity: 1;
}

.workspace-rail {
  container-type: inline-size;
  --workspace-tab-inset: 1px;
  --workspace-leading-inset: max(8px, var(--app-traffic-light-clearance, 0px));
  --workspace-lead-tab-width: calc(var(--workspace-sidebar-width, 250px) - var(--workspace-leading-inset));
  --workspace-scroll-controls-width: 3.375rem;
}

@media (min-resolution: 2dppx) {
  .workspace-rail {
    --workspace-tab-inset: 0.5px;
  }
}

@supports not (border-width: 0.5px) {
  .workspace-rail {
    --workspace-tab-inset: 1px;
  }

  .workspace-tab--active,
  .workspace-liquid-tab {
    border-top-width: 1px;
    border-left-width: 1px;
    border-right-width: 1px;
  }

  .workspace-tab--inactive + .workspace-tab--inactive::before {
    border-left-width: 1px;
  }

  .workspace-tab--lead,
  .workspace-liquid-tab--lead {
    border-left-width: 0;
  }

  .workspace-leading-cap {
    border-top-width: 1px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .workspace-leading-cap,
  .workspace-tab--inactive + .workspace-tab--inactive::before {
    transition: none;
  }
}

.workspace-tab {
  box-sizing: border-box;
  max-width: 13rem;
  max-width: min(13rem, max(0px, calc(100cqw - var(--workspace-scroll-controls-width))));
}

.workspace-tab:first-of-type {
  width: var(--workspace-lead-tab-width);
  max-width: var(--workspace-lead-tab-width);
  max-width: min(var(--workspace-lead-tab-width), max(0px, calc(100cqw - var(--workspace-scroll-controls-width))));
}

.workspace-tab:only-of-type {
  max-width: var(--workspace-lead-tab-width);
  max-width: min(var(--workspace-lead-tab-width), 100cqw);
}

.workspace-tab-label {
  display: grid;
}

.workspace-tab-label::after {
  content: attr(data-label);
  content: attr(data-label) / '';
  font-weight: 500;
  height: 0;
  visibility: hidden;
  overflow: hidden;
  white-space: nowrap;
  pointer-events: none;
  user-select: none;
}

.workspace-scroll-controls {
  width: var(--workspace-scroll-controls-width);
}

.workspace-strip {
  overscroll-behavior-x: contain;
  scrollbar-width: none;
}

.workspace-strip::-webkit-scrollbar {
  display: none;
}
</style>
