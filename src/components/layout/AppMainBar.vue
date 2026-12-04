<script setup lang="ts">
import WindowControls from './WindowControls.vue'

defineProps<{
  pageTitle?: string
  showWindowControls: boolean
}>()
</script>

<template>
  <header
    role="banner"
    class="app-main-bar flex shrink-0 h-10 items-center overflow-hidden"
    :class="{
      'app-main-bar--leading': Boolean($slots.leading),
      'app-main-bar--native-controls': showWindowControls,
    }"
    data-tauri-drag-region
  >
    <div
      v-if="$slots.leading"
      class="flex h-full min-w-0 items-center"
      :class="{ 'flex-1': !$slots.title }"
      data-tauri-drag-region
    >
      <slot name="leading" />
    </div>

    <div
      v-if="$slots.title || !$slots.leading"
      class="flex gap-2 h-full min-w-0 items-center"
      :class="{ 'pl-2': Boolean($slots.leading) }"
      data-tauri-drag-region
    >
      <slot name="title">
        <h1
          v-if="pageTitle"
          class="text-body font-medium min-w-0 select-none truncate"
          :title="pageTitle"
          data-tauri-drag-region
        >
          {{ pageTitle }}
        </h1>
        <span
          v-else
          class="text-xs text-muted-foreground font-semibold select-none"
          data-tauri-drag-region
        >
          SqlKit
        </span>
      </slot>
    </div>

    <div
      class="shrink-0 h-full min-w-6"
      :class="{ 'flex-1': !($slots.leading && !$slots.title) }"
      data-tauri-drag-region
    />

    <div
      v-if="$slots.actions"
      class="flex shrink-0 gap-2 items-center"
      :class="{ 'pr-2': Boolean($slots.utilities) || showWindowControls }"
    >
      <slot name="actions" />
    </div>

    <div
      v-if="$slots.utilities"
      class="flex shrink-0 h-full items-center"
      :class="{ 'pr-1': showWindowControls }"
    >
      <slot name="utilities" />
    </div>

    <WindowControls v-if="showWindowControls" class="shrink-0" />
  </header>
</template>

<style scoped>
.app-main-bar {
  padding-inline-start: max(12px, var(--app-traffic-light-clearance, 0px));
  padding-inline-end: 8px;
}

.app-main-bar--leading {
  padding-inline-start: max(8px, var(--app-traffic-light-clearance, 0px));
}

.app-main-bar--native-controls {
  padding-inline-end: 0;
}
</style>
