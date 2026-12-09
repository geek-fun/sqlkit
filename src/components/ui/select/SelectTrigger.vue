<script setup lang="ts">
import type { SelectTriggerProps } from 'radix-vue'
import type { HTMLAttributes } from 'vue'
import { SelectIcon, SelectTrigger } from 'radix-vue'
import { computed } from 'vue'
import { cn } from '@/lib/utils'

const props = defineProps<SelectTriggerProps & { class?: HTMLAttributes['class'] }>()

const delegatedProps = computed(() => {
  const { class: _, ...delegated } = props
  return delegated
})
</script>

<template>
  <SelectTrigger
    v-bind="delegatedProps"
    :class="cn(
      'group ui-pressable flex h-8 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-1.5 text-sm transition-[border-color,background-color,color,box-shadow] duration-150 motion-reduce:transition-none placeholder:text-muted-foreground focus:outline-none focus:border-primary focus:ring-1 focus:ring-inset focus:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50 [&>span]:line-clamp-1 [&>span]:flex-1 [&>span]:min-w-0 [&>span]:overflow-hidden cursor-pointer',
      props.class,
    )"
  >
    <slot />
    <SelectIcon as-child>
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        class="opacity-50 h-4 w-4 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none"
      >
        <path d="m6 9 6 6 6-6" />
      </svg>
    </SelectIcon>
  </SelectTrigger>
</template>
