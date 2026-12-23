<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { ResizeHandle } from '@/components/ui/resize-handle'
import { isMobile } from '@/mobile/platform'

defineProps<{
  open: boolean
  title?: string
  resizeLabel: string
  modelValue: number
  minWidth: number
  maxWidth: number
  defaultWidth: number
}>()

const emit = defineEmits<{
  'update:modelValue': [size: number]
  'close': []
  'resizing': [active: boolean]
}>()

const { t } = useI18n()
</script>

<template>
  <aside
    id="app-utility-pane"
    class="app-utility-pane min-h-0 min-w-0 overflow-hidden"
    :class="{ 'app-utility-pane--open': open }"
    :aria-label="open ? title : undefined"
    :aria-hidden="!open"
    :inert="!open"
  >
    <div class="app-utility-pane-surface bg-background flex flex-col h-full relative overflow-hidden">
      <ResizeHandle
        :model-value="modelValue"
        :label="resizeLabel"
        grow="left"
        :min="minWidth"
        :max="maxWidth"
        :initial="defaultWidth"
        class="inset-y-0 left-0 absolute z-30"
        @update:model-value="emit('update:modelValue', $event)"
        @dragging="emit('resizing', $event)"
      />
      <header class="app-utility-pane-header px-2 flex shrink-0 gap-1 h-10 items-center" :data-tauri-drag-region="isMobile ? undefined : ''">
        <Transition name="pane-title" mode="out-in">
          <h2
            v-if="title"
            :key="title"
            class="text-body font-semibold pl-2 min-w-0 select-none truncate"
            :title="title"
            :data-tauri-drag-region="isMobile ? undefined : ''"
          >
            {{ title }}
          </h2>
        </Transition>
        <div class="flex-1 h-full min-w-2" :data-tauri-drag-region="isMobile ? undefined : ''" />
        <div id="app-pane-header-actions" class="flex shrink-0 gap-0.5 items-center" />
        <slot name="utilities" />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          class="text-muted-foreground shrink-0 h-8 w-8 hover:text-foreground"
          :aria-label="t('common.buttons.close')"
          :title="t('common.buttons.close')"
          :data-mobile-back="isMobile && open ? 'utility' : undefined"
          @click="emit('close')"
        >
          <span class="i-carbon-close h-4 w-4" aria-hidden="true" />
        </Button>
      </header>
      <div class="flex-1 min-h-0 overflow-hidden">
        <slot />
      </div>
    </div>
  </aside>
</template>

<style scoped>
.app-utility-pane {
  grid-column: 3;
  border-radius: var(--radius);
}

.app-utility-pane-surface {
  width: var(--app-utility-pane-width);
  border: 0.5px solid var(--workspace-divider);
  border-radius: var(--radius);
  opacity: 0;
  transition: opacity var(--utility-pane-motion);
}

.app-utility-pane-header {
  border-bottom: 0.5px solid var(--workspace-divider);
}

.app-utility-pane--open .app-utility-pane-surface {
  opacity: 1;
}

@supports not (border-width: 0.5px) {
  .app-utility-pane-header {
    border-bottom-width: 1px;
  }

  .app-utility-pane-surface {
    border-width: 1px;
  }
}

.pane-title-enter-active {
  transition: opacity 130ms var(--motion-ease-out);
}

.pane-title-leave-active {
  transition: opacity 85ms ease-in;
}

.pane-title-enter-from,
.pane-title-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .pane-title-enter-active,
  .pane-title-leave-active {
    transition: none;
  }
}
</style>
