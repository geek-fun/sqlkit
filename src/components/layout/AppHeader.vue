<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useTransferStore } from '@/store/transferStore'
import WindowControls from './WindowControls.vue'

defineProps<{
  hideAiButton?: boolean
  workspaceHeader?: boolean
  isMac: boolean
  reserveTrafficLights: boolean
}>()

const emit = defineEmits<{
  toggleAi: []
  toggleTaskManager: []
}>()

const transferStore = useTransferStore()
const { taskCount } = storeToRefs(transferStore)
</script>

<template>
  <header
    class="flex shrink-0 gap-1 h-10 items-center overflow-hidden"
    :style="{ paddingLeft: !workspaceHeader && reserveTrafficLights ? '78px' : undefined }"
    :class="[
      isMac ? '' : 'flex-row-reverse',
      workspaceHeader ? 'workspace-header relative bg-background' : 'border-b bg-chrome',
    ]"
    data-tauri-drag-region
  >
    <WindowControls class="shrink-0 relative z-10" />
    <div class="pr-2 flex flex-1 h-full min-w-0 items-center" :class="{ 'pl-2': !workspaceHeader }">
      <div
        v-if="workspaceHeader"
        class="border-r bg-chrome shrink-0 h-full w-[var(--app-nav-rail-width)]"
        data-tauri-drag-region
      />
      <div
        class="flex h-full min-w-0 items-center"
        :class="{ 'flex-1 relative z-10': workspaceHeader }"
        data-tauri-drag-region
      >
        <slot>
          <span class="text-xs text-muted-foreground font-semibold select-none" data-tauri-drag-region>SqlKit</span>
        </slot>
      </div>
      <div class="h-full min-w-8" :class="{ 'flex-1': !workspaceHeader }" data-tauri-drag-region />
      <div class="flex shrink-0 items-center relative z-10">
        <TooltipProvider>
          <Tooltip v-if="!hideAiButton">
            <TooltipTrigger as-child>
              <Button variant="ghost" size="icon" class="shrink-0 h-8 w-8" :aria-label="$t('aside.aiAssistant')" @click="emit('toggleAi')">
                <span class="i-carbon-chat-bot h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{{ $t('aside.aiAssistant') }}</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger as-child>
              <Button variant="ghost" size="icon" class="shrink-0 h-8 w-8 relative" :aria-label="$t('transfer.tasks.title')" @click="emit('toggleTaskManager')">
                <span class="i-carbon-list-boxes h-4 w-4" />
                <span
                  v-if="taskCount > 0"
                  class="text-caption text-foreground font-medium px-1 border border-border rounded-full bg-secondary flex h-4 min-w-4 items-center justify-center absolute -right-0.5 -top-0.5"
                >
                  {{ taskCount > 9 ? '9+' : taskCount }}
                </span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>{{ $t('transfer.tasks.title') }}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
    </div>
  </header>
</template>

<style scoped>
.workspace-header::before {
  content: '';
  position: absolute;
  bottom: 0;
  left: var(--app-nav-rail-width);
  right: 0;
  height: 1px;
  background-color: hsl(var(--border));
  pointer-events: none;
  z-index: 0;
}
</style>
