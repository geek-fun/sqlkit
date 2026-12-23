<script setup lang="ts">
import { isMobile } from '@/mobile/platform'
import WindowControls from './WindowControls.vue'

defineProps<{
  pageTitle?: string
  showWindowControls: boolean
  leadingTrack?: 'open' | 'collapsed'
  hasLeading?: boolean
}>()
</script>

<template>
  <header
    role="banner"
    class="app-main-bar shrink-0 h-10 relative overflow-hidden isolate"
    :class="leadingTrack
      ? 'app-main-bar--split'
      : [
        'flex items-center',
        {
          'app-main-bar--leading': Boolean(hasLeading || $slots.leading),
          'app-main-bar--native-controls': showWindowControls,
        },
      ]"
    :data-tauri-drag-region="isMobile ? undefined : ''"
  >
    <template v-if="leadingTrack">
      <div
        id="app-main-bar-leading"
        class="app-main-bar-leading flex h-full min-w-0 items-center"
        :class="{ 'app-main-bar-leading--collapsed': leadingTrack === 'collapsed' }"
        :data-tauri-drag-region="isMobile ? undefined : ''"
      >
        <slot name="leading" />
      </div>

      <div
        class="app-main-bar-main bg-background flex h-full min-w-0 items-center"
        :class="{
          'app-main-bar-main--open': leadingTrack === 'open',
          'app-main-bar-main--native-controls': showWindowControls,
        }"
        :data-tauri-drag-region="isMobile ? undefined : ''"
      >
        <div id="app-main-bar-title" class="flex gap-2 h-full min-w-0 items-center" :data-tauri-drag-region="isMobile ? undefined : ''">
          <slot name="title" />
        </div>

        <div class="flex-1 shrink-0 h-full min-w-6" :data-tauri-drag-region="isMobile ? undefined : ''" />

        <div
          id="app-main-bar-actions"
          class="app-main-bar-actions flex shrink-0 gap-2 items-center"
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
      </div>
    </template>

    <template v-else>
      <div
        v-if="hasLeading || $slots.leading"
        id="app-main-bar-leading"
        class="flex h-full min-w-0 items-center"
        :class="{ 'flex-1': !$slots.title }"
        :data-tauri-drag-region="isMobile ? undefined : ''"
      >
        <slot name="leading" />
      </div>

      <div
        v-if="$slots.title || !(hasLeading || $slots.leading)"
        class="flex gap-2 h-full min-w-0 items-center"
        :class="{ 'pl-2': Boolean(hasLeading || $slots.leading) }"
        :data-tauri-drag-region="isMobile ? undefined : ''"
      >
        <slot name="title">
          <Transition name="bar-title" mode="out-in">
            <h1
              v-if="pageTitle"
              :key="pageTitle"
              class="text-body font-medium min-w-0 select-none truncate"
              :title="pageTitle"
              :data-tauri-drag-region="isMobile ? undefined : ''"
            >
              {{ pageTitle }}
            </h1>
            <span
              v-else
              key="brand"
              class="text-xs text-muted-foreground font-semibold select-none"
              :data-tauri-drag-region="isMobile ? undefined : ''"
            >
              SqlKit
            </span>
          </Transition>
        </slot>
      </div>

      <div
        class="shrink-0 h-full min-w-6"
        :class="{ 'flex-1': !((hasLeading || $slots.leading) && !$slots.title) }"
        :data-tauri-drag-region="isMobile ? undefined : ''"
      />

      <div
        id="app-main-bar-actions"
        class="app-main-bar-actions flex shrink-0 gap-2 items-center"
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
    </template>
  </header>
</template>

<style scoped>
.app-main-bar {
  padding-inline-start: max(12px, var(--app-traffic-light-clearance, 0px));
  padding-inline-end: 8px;
}

/* Title separator behind bar content so the selected connection tab paints over it
   and stays joined to the chrome toolbar below. Split bars draw borders per track so
   an opaque trailing background cannot hide the line when collapsed, while keeping
   the open chrome sidebar track uninterrupted. */
.app-main-bar:not(.app-main-bar--split)::after {
  content: '';
  position: absolute;
  inset-inline: 0;
  bottom: 0;
  z-index: -1;
  border-bottom: 0.5px solid var(--workspace-divider);
  pointer-events: none;
}

.app-main-bar--leading {
  padding-inline-start: max(8px, var(--app-traffic-light-clearance, 0px));
}

.app-main-bar--native-controls {
  padding-inline-end: 0;
}

.app-main-bar--split {
  display: grid;
  grid-template-columns: var(--app-leading-track) minmax(0, 1fr);
  padding-inline: 0;
  transition: grid-template-columns var(--app-leading-motion, 0ms);
}

.app-main-bar-leading {
  padding-inline-start: max(8px, var(--app-traffic-light-clearance, 0px));
  padding-inline-end: 8px;
  border-bottom: 0.5px solid transparent;
  transition: border-bottom-color var(--app-leading-motion, 0ms);
}

.app-main-bar-leading--collapsed {
  border-bottom-color: var(--workspace-divider);
}

.app-main-bar-main {
  padding-inline-start: 12px;
  padding-inline-end: 8px;
  border-bottom: 0.5px solid var(--workspace-divider);
  border-top-left-radius: 0;
  transition: border-top-left-radius var(--app-leading-motion, 0ms);
}

.app-main-bar-main--open {
  border-left: 0.5px solid var(--workspace-divider);
  border-top-left-radius: var(--radius);
}

@supports not (border-width: 0.5px) {
  .app-main-bar:not(.app-main-bar--split)::after,
  .app-main-bar-leading,
  .app-main-bar-main {
    border-bottom-width: 1px;
  }

  .app-main-bar-main--open {
    border-left-width: 1px;
  }
}

.app-main-bar-main--native-controls {
  padding-inline-end: 0;
}

.app-main-bar-actions:empty {
  display: none;
}

.bar-title-enter-active {
  transition: opacity 130ms var(--motion-ease-out);
}

.bar-title-leave-active {
  transition: opacity 85ms ease-in;
}

.bar-title-enter-from,
.bar-title-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .bar-title-enter-active,
  .bar-title-leave-active,
  .app-main-bar-leading {
    transition: none;
  }
}
</style>
