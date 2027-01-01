<script setup lang="ts">
import { inject } from 'vue'
import { taskActionTarget } from './mobileTask'

const target = inject(taskActionTarget, null)
</script>

<template>
  <Teleport :to="target ?? 'body'" :disabled="!target">
    <slot />
  </Teleport>
</template>
