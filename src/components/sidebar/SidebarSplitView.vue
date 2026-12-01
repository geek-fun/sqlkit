<script setup lang="ts">
import { useElementSize } from '@vueuse/core'
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ResizeHandle } from '@/components/ui/resize-handle'

type Props = {
  bottomOpen: boolean
  bottomMaxPercent?: number
}

const props = withDefaults(defineProps<Props>(), {
  bottomMaxPercent: 50,
})

const emit = defineEmits<{
  (e: 'resize'): void
}>()

const STORAGE_KEY = 'sqlkit.sidebar.savedQueries.height'
const MIN_HEIGHT = 60
const containerEl = ref<HTMLElement | null>(null)
const { t } = useI18n()
const { height } = useElementSize(containerEl)
const bottomHeight = ref(280)
const maxHeight = computed(() => Math.max(MIN_HEIGHT, Math.floor(height.value * props.bottomMaxPercent / 100)))
const clampedBottomHeight = computed(() => Math.min(bottomHeight.value, maxHeight.value))

const updateHeight = (value: number) => {
  bottomHeight.value = value
  localStorage.setItem(STORAGE_KEY, String(value))
  emit('resize')
}

onMounted(() => {
  const saved = localStorage.getItem(STORAGE_KEY)
  if (saved) {
    const h = Number.parseInt(saved, 10)
    if (!Number.isNaN(h) && h >= MIN_HEIGHT) {
      bottomHeight.value = h
    }
  }
})
</script>

<template>
  <div ref="containerEl" class="flex flex-col h-full overflow-hidden">
    <!-- Top slot: takes all remaining space -->
    <div class="flex-1 min-h-0 overflow-auto">
      <slot name="top" />
    </div>

    <!-- Bottom slot: always rendered so the panel header is visible.
         When bottomOpen is false, height is auto (just header).
         When bottomOpen is true, height is fixed and resize handle appears. -->
    <template v-if="bottomOpen">
      <ResizeHandle
        :model-value="clampedBottomHeight"
        :label="t('common.resize.savedQueries')"
        grow="up"
        :min="MIN_HEIGHT"
        :max="maxHeight"
        :initial="280"
        @update:model-value="updateHeight"
      />
      <div
        class="shrink-0 overflow-auto"
        :style="{ height: `${clampedBottomHeight}px` }"
      >
        <slot name="bottom" />
      </div>
    </template>
    <template v-else>
      <div class="shrink-0">
        <slot name="bottom" />
      </div>
    </template>
  </div>
</template>
