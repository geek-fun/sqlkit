<script setup lang="ts">
import type { HTMLAttributes } from 'vue'
import { computed, onDeactivated, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

const props = withDefaults(defineProps<{
  modelValue: number
  min: number
  max: number
  initial: number
  label: string
  grow: 'left' | 'right' | 'up' | 'down'
  step?: number
  class?: HTMLAttributes['class']
}>(), { step: 16 })

const emit = defineEmits<{
  'update:modelValue': [size: number]
  'dragging': [active: boolean]
}>()

const { t } = useI18n()
const open = ref(false)
const vertical = computed(() => props.grow === 'left' || props.grow === 'right')
const direction = computed(() => props.grow === 'right' || props.grow === 'down'
  ? 1
  : -1)
const clamp = (size: number) => Math.round(Math.min(props.max, Math.max(props.min, size)))
const size = computed(() => clamp(props.modelValue))
let drag: { id: number, origin: number, size: number } | undefined
let dragged = false
let dragging = false

const setDragging = (active: boolean) => {
  if (dragging === active)
    return
  dragging = active
  emit('dragging', active)
}

const resize = (value: number) => {
  const next = clamp(value)
  if (next !== size.value)
    emit('update:modelValue', next)
}

const position = (event: PointerEvent) => vertical.value ? event.clientX : event.clientY

const start = (event: PointerEvent) => {
  if (event.button !== 0 || !event.isPrimary)
    return
  dragged = false
  drag = {
    id: event.pointerId,
    origin: position(event),
    size: size.value,
  }
  const handle = event.currentTarget as HTMLElement
  handle.setPointerCapture(event.pointerId)
}

const move = (event: PointerEvent) => {
  if (drag?.id !== event.pointerId)
    return
  const delta = position(event) - drag.origin
  if (!dragged && Math.abs(delta) < 3)
    return
  dragged = true
  setDragging(true)
  open.value = false
  resize(drag.size + delta * direction.value)
}

const stop = () => {
  drag = undefined
  setDragging(false)
}

const suppressDragClick = (event: MouseEvent) => {
  if (event.detail > 0 && dragged) {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  dragged = false
}

const handleKey = (event: KeyboardEvent) => {
  const previous = vertical.value ? 'ArrowLeft' : 'ArrowUp'
  const next = vertical.value ? 'ArrowRight' : 'ArrowDown'
  const values = {
    [previous]: size.value - props.step * direction.value,
    [next]: size.value + props.step * direction.value,
    Home: props.min,
    End: props.max,
  }
  const value = values[event.key]
  if (typeof value !== 'number')
    return
  event.preventDefault()
  event.stopPropagation()
  resize(value)
}

onDeactivated(() => {
  open.value = false
  stop()
})
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <button
        type="button"
        role="separator"
        :aria-label="label"
        :aria-orientation="vertical ? 'vertical' : 'horizontal'"
        :aria-valuemin="min"
        :aria-valuemax="max"
        :aria-valuenow="size"
        :title="label"
        :class="cn(
          'resize-handle shrink-0 touch-none appearance-none border-0 bg-transparent px-0 py-0 text-muted-foreground hover:bg-accent focus-visible:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring',
          vertical ? 'resize-handle-vertical w-2 cursor-col-resize' : 'resize-handle-horizontal h-2 cursor-row-resize',
          props.class,
        )"
        @pointerdown="start"
        @pointermove="move"
        @pointerup="stop"
        @pointercancel="stop"
        @lostpointercapture="stop"
        @click.capture="suppressDragClick"
        @keydown="handleKey"
      />
    </PopoverTrigger>
    <PopoverContent :side="vertical ? 'right' : 'top'" :aria-label="label" class="p-2 w-auto motion-reduce:animate-none!">
      <div class="flex flex-wrap gap-1">
        <Button variant="ghost" size="sm" :disabled="size <= min" @click="resize(size - step)">
          {{ t('common.resize.decrease') }}
        </Button>
        <Button variant="ghost" size="sm" :disabled="size >= max" @click="resize(size + step)">
          {{ t('common.resize.increase') }}
        </Button>
        <Button variant="ghost" size="sm" :disabled="size === clamp(initial)" @click="resize(initial)">
          {{ t('common.resize.reset') }}
        </Button>
      </div>
    </PopoverContent>
  </Popover>
</template>

<style scoped>
.resize-handle {
  display: grid;
  place-items: center;
}

.resize-handle::before {
  content: '';
  background: currentColor;
  border-radius: 2px;
  opacity: 0.28;
  transition: opacity 150ms ease;
  pointer-events: none;
}

.resize-handle:hover::before,
.resize-handle:focus-visible::before,
.resize-handle[data-state='open']::before {
  opacity: 0.85;
}

@media (prefers-reduced-motion: reduce) {
  .resize-handle::before {
    transition: none;
  }
}

.resize-handle-vertical {
  cursor: col-resize;
}

.resize-handle-horizontal {
  cursor: row-resize;
}

.resize-handle-vertical::before {
  width: 2px;
  height: 16px;
}

.resize-handle-horizontal::before {
  width: 16px;
  height: 2px;
}
</style>
