<script setup lang="ts">
import { computed, ref } from 'vue'

type Props = {
  label: string
  icon: string
  iconColor: string
  count?: number
  defaultOpen?: boolean
  open?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  count: undefined,
  defaultOpen: false,
  open: undefined,
})

const emit = defineEmits<{
  (e: 'toggle', open: boolean): void
}>()

const internalOpen = ref(props.defaultOpen)
const open = computed(() => props.open ?? internalOpen.value)

function toggle() {
  internalOpen.value = !open.value
  emit('toggle', internalOpen.value)
}
</script>

<template>
  <div>
    <button
      class="ui-pressable text-xs text-muted-foreground font-medium px-2 py-1 rounded-none flex gap-1.5 w-full cursor-pointer transition-colors duration-150 items-center focus-visible:outline-none hover:bg-accent/40 focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset motion-reduce:transition-none"
      :aria-expanded="open"
      @click="toggle"
    >
      <span
        class="i-carbon-chevron-right shrink-0 h-3 w-3 transition-transform duration-150 ease-out motion-reduce:transition-none"
        :class="{ 'rotate-90': open }"
      />
      <span class="shrink-0 h-3.5 w-3.5" :class="[icon, iconColor]" />
      <span class="text-left flex-1 truncate">{{ label }}</span>
      <span
        v-if="count !== undefined"
        class="text-xs text-muted-foreground shrink-0"
      >
        {{ count }}
      </span>
    </button>
    <div v-if="open" class="py-0.5">
      <slot />
    </div>
  </div>
</template>
