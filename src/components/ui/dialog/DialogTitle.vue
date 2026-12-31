<script setup lang="ts">
import type { DialogTitleProps } from 'radix-vue'
import type { HTMLAttributes } from 'vue'
import { DialogTitle } from 'radix-vue'
import { computed, inject } from 'vue'
import { cn } from '@/lib/utils'

import { taskTitleTarget } from './mobileTask'

const props = defineProps<DialogTitleProps & { class?: HTMLAttributes['class'] }>()
const target = inject(taskTitleTarget, null)
const delegatedProps = computed(() => {
  const { class: _, ...delegated } = props
  return delegated
})
</script>

<template>
  <Teleport :to="target ?? 'body'" :disabled="!target">
    <DialogTitle
      v-bind="delegatedProps"
      :class="cn('text-base font-semibold leading-none tracking-tight', props.class)"
    >
      <slot />
    </DialogTitle>
  </Teleport>
</template>
