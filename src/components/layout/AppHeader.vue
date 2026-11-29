<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { usePlatform } from '@/composables/usePlatform'
import { shouldReserveMacTrafficLightInset, useWindowControls } from '@/composables/useWindowControls'
import { useTransferStore } from '@/store/transferStore'
import WindowControls from './WindowControls.vue'

defineProps<{
  hideAiButton?: boolean
}>()

const emit = defineEmits<{
  toggleAi: []
  toggleTaskManager: []
}>()

const transferStore = useTransferStore()
const { taskCount } = storeToRefs(transferStore)

const windowControls = useWindowControls()
const { isMac, platformReady } = usePlatform()

const trafficLightInset = computed(() => {
  if (!platformReady.value)
    return '78px'
  return shouldReserveMacTrafficLightInset(isMac.value, windowControls.isFullscreen.value, true)
    ? '78px'
    : '0px'
})
</script>

<template>
  <div
    class="border-b bg-chrome flex shrink-0 gap-1 h-10 items-center overflow-hidden"
    :style="{ paddingLeft: trafficLightInset }"
    :class="[
      isMac ? '' : 'flex-row-reverse',
    ]"
    data-tauri-drag-region
  >
    <WindowControls class="shrink-0" />
    <div class="px-2 flex flex-1 h-full min-w-0 items-center">
      <div class="flex h-full min-w-0 items-center">
        <slot>
          <span class="text-xs text-muted-foreground font-semibold select-none" data-tauri-drag-region>SqlKit</span>
        </slot>
      </div>
      <div class="flex-1 h-full min-w-8" data-tauri-drag-region />
      <div class="flex shrink-0 items-center">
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
  </div>
</template>
