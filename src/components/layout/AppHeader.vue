<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import WindowControls from './WindowControls.vue'

defineProps<{
  workspaceHeader?: boolean
  workspaceSidebarOpen?: boolean
  showWindowControls: boolean
  pageTitle?: string
  paneTitle?: string
}>()

const emit = defineEmits<{
  closePane: []
}>()

const { t } = useI18n()
</script>

<template>
  <header
    class="app-windowbar flex shrink-0 h-10 items-center relative overflow-hidden"
    :class="{
      'app-windowbar--native-controls': showWindowControls,
      'workspace-header bg-background': workspaceHeader && !$slots.workspaceTitle,
      'pl-[var(--window-leading-inset)]': !workspaceHeader && !$slots.workspaceTitle,
    }"
    data-tauri-drag-region
  >
    <WindowControls class="right-0 top-0 absolute z-10" />
    <div
      v-if="paneTitle"
      class="window-pane-title flex h-full items-center top-0 absolute z-10"
      data-tauri-drag-region
    >
      <h2 class="text-body font-semibold pl-3 min-w-0 select-none truncate" :title="paneTitle" data-tauri-drag-region>
        {{ paneTitle }}
      </h2>
      <div id="app-pane-header-actions" class="ml-auto flex gap-0.5 min-w-0 items-center" />
      <button
        type="button"
        class="pane-header-icon-btn shrink-0"
        :aria-label="t('common.buttons.close')"
        :title="t('common.buttons.close')"
        @click="emit('closePane')"
      >
        <span class="i-carbon-close h-4 w-4" />
      </button>
    </div>
    <div class="window-utility-buttons h-full top-0 absolute z-10">
      <slot name="utilities" />
    </div>
    <div
      class="flex-1 h-full min-w-0"
      :class="$slots.workspaceTitle ? 'workspace-header-columns' : 'flex items-center'"
    >
      <div
        v-if="$slots.workspaceTitle"
        class="workspace-navigation flex shrink-0 h-full items-center"
        data-tauri-drag-region
      >
        <slot />
      </div>
      <div
        v-else-if="workspaceHeader"
        class="workspace-header-spacer shrink-0 h-full w-[var(--window-leading-inset)]"
        data-tauri-drag-region
      />
      <div
        class="pr-2 flex flex-1 h-full min-w-0 items-center"
        :class="{
          'workspace-title border-b border-l': $slots.workspaceTitle,
          'workspace-title--joined': $slots.workspaceTitle && workspaceSidebarOpen,
          'pl-3': !$slots.workspaceTitle && !workspaceHeader,
        }"
        data-tauri-drag-region
      >
        <slot v-if="$slots.workspaceTitle" name="workspaceTitle" />
        <template v-else>
          <div
            class="flex h-full min-w-0 items-center"
            :class="{ 'flex-1 relative z-10': workspaceHeader }"
            data-tauri-drag-region
          >
            <slot>
              <h1
                v-if="pageTitle"
                class="text-body font-medium select-none truncate"
                :title="pageTitle"
                data-tauri-drag-region
              >
                {{ pageTitle }}
              </h1>
              <span v-else class="text-xs text-muted-foreground font-semibold select-none" data-tauri-drag-region>SqlKit</span>
            </slot>
          </div>
          <div class="h-full min-w-8" :class="{ 'flex-1': !workspaceHeader }" data-tauri-drag-region />
        </template>
        <div v-if="$slots.actions" class="pr-2 flex shrink-0 gap-2 items-center">
          <slot name="actions" />
        </div>
      </div>
    </div>
  </header>
</template>

<style scoped>
.app-windowbar {
  --app-utility-buttons-width: 72px;
  padding-right: max(
    var(--app-utility-inset),
    calc(var(--app-utility-buttons-width) + var(--window-controls-width, 0px))
  );
}

.app-windowbar--native-controls {
  --window-controls-width: 8.25rem;
}

.window-utility-buttons {
  right: var(--window-controls-width, 0px);
}

.window-pane-title {
  right: calc(var(--window-controls-width, 0px) + var(--app-utility-buttons-width));
  width: max(0px, calc(var(--app-utility-inset) - var(--app-utility-buttons-width)));
  gap: 2px;
}

.pane-header-icon-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: hsl(var(--muted-foreground));
  cursor: pointer;
  transition: all 0.15s;
}

.pane-header-icon-btn:hover {
  background: hsl(var(--muted));
  color: hsl(var(--foreground));
}

.workspace-header {
  background-clip: content-box;
}

.workspace-header-columns {
  display: grid;
  grid-template-columns: max(
    calc(var(--app-nav-rail-width) + var(--workspace-sidebar-width)),
    calc(var(--window-leading-inset) + 44px)
  ) minmax(0, 1fr);
  transition: grid-template-columns var(--workspace-sidebar-motion);
}

.workspace-navigation {
  padding-inline-start: var(--window-leading-inset);
}

.workspace-title {
  border-color: transparent;
  transition:
    background-color var(--workspace-sidebar-motion),
    border-color var(--workspace-sidebar-motion),
    border-top-left-radius var(--workspace-sidebar-motion);
}

.workspace-title--joined {
  border-color: var(--workspace-divider);
  background-color: hsl(var(--background));
}

.workspace-title.workspace-title--joined {
  border-top-left-radius: var(--radius);
}

.workspace-header-spacer::before {
  content: '';
  position: absolute;
  inset: 0 auto 0 0;
  box-sizing: border-box;
  width: var(--app-nav-rail-width);
  background-color: hsl(var(--chrome));
  pointer-events: none;
}

.workspace-header::before {
  content: '';
  position: absolute;
  bottom: 0;
  left: var(--app-nav-rail-width);
  right: var(--app-utility-inset);
  height: 1px;
  background-color: var(--workspace-divider);
  pointer-events: none;
  z-index: 0;
}
</style>
