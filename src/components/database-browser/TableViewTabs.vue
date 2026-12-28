<script setup lang="ts">
import type { TableViewSubPage } from '@/store'
import { onActivated, ref, toRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useLiquidIndicator } from '@/composables/useLiquidIndicator'

const props = defineProps<{ active: TableViewSubPage }>()
const emit = defineEmits<{ select: [page: TableViewSubPage] }>()
const { t } = useI18n()
const activeSubPage = toRef(props, 'active')
const subPages: TableViewSubPage[] = [
  'data',
  'schema',
  'indexes',
  'foreign_keys',
  'triggers',
]

const subPageTabsRef = ref<HTMLElement | null>(null)
const {
  visible: subPageIndicatorVisible,
  isMoving: subPageIndicatorMoving,
  indicatorStyle: subPageIndicatorStyle,
  sync: syncSubPageIndicator,
} = useLiquidIndicator({
  containerRef: subPageTabsRef,
  getActiveElement: () => subPageTabsRef.value?.querySelector<HTMLElement>('button[aria-pressed="true"]') ?? null,
  watchSources: [
    activeSubPage,
  ],
  jellyIntensity: 0,
  mapRect: rect => ({
    left: rect.left,
    top: rect.top + rect.height - 2,
    width: rect.width,
    height: 2,
  }),
})

onActivated(() => syncSubPageIndicator({ immediate: true }))
</script>

<template>
  <div ref="subPageTabsRef" class="table-view-tabs flex min-w-0 relative overflow-x-auto">
    <span
      v-show="subPageIndicatorVisible"
      aria-hidden="true"
      class="subpage-liquid-bar rounded-full bg-primary pointer-events-none left-0 top-0 absolute z-10"
      :class="{ 'subpage-liquid-bar--moving': subPageIndicatorMoving }"
      :style="subPageIndicatorStyle"
    />
    <button
      v-for="page in subPages"
      :key="page"
      type="button"
      class="ui-pressable text-xs font-medium px-3 py-2 border-b-2 shrink-0 cursor-pointer transition-[color,border-color] duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset motion-reduce:transition-none"
      :class="activeSubPage === page
        ? subPageIndicatorVisible
          ? 'border-transparent text-foreground'
          : 'border-primary text-foreground'
        : 'border-transparent text-muted-foreground hover:text-foreground'"
      :aria-pressed="activeSubPage === page"
      @click="emit('select', page)"
    >
      {{ t(`components.dataTableView.subviews.${page}`) }}
    </button>
  </div>
</template>

<style scoped>
.subpage-liquid-bar {
  transform-origin: center center;
}

.subpage-liquid-bar--moving {
  will-change: transform, width;
}
</style>
