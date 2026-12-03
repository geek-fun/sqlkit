<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useTransferStore } from '@/store/transferStore'

const props = defineProps<{
  activePanel: 'ai' | 'tasks' | null
  disableAiButton?: boolean
  aiButtonDisabledReason?: string
}>()

const emit = defineEmits<{
  toggle: [panel: 'ai' | 'tasks']
}>()

const { t } = useI18n()
const transferStore = useTransferStore()
const assistantButton = useTemplateRef<InstanceType<typeof Button>>('assistantButton')
const tasksButton = useTemplateRef<InstanceType<typeof Button>>('tasksButton')

const assistantTooltip = computed(() => props.disableAiButton && props.aiButtonDisabledReason
  ? props.aiButtonDisabledReason
  : t('aside.aiAssistant'))

function focus(panel: 'ai' | 'tasks'): void {
  const button = panel === 'ai'
    ? assistantButton.value
    : tasksButton.value
  button?.$el.focus()
}

defineExpose({ focus })
</script>

<template>
  <div
    class="px-1 flex shrink-0 h-full w-[var(--app-utility-buttons-width)] items-center"
    role="group"
    :aria-label="`${t('aside.aiAssistant')} / ${t('aside.tasks')}`"
  >
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger as-child>
          <Button
            ref="assistantButton"
            type="button"
            variant="ghost"
            size="icon"
            class="text-muted-foreground shrink-0 h-8 w-8 aria-expanded:text-primary-text aria-expanded:bg-secondary"
            :class="disableAiButton && 'opacity-50 cursor-not-allowed hover:bg-transparent hover:text-current'"
            :aria-label="t('aside.aiAssistant')"
            :aria-disabled="disableAiButton || undefined"
            :aria-expanded="activePanel === 'ai'"
            :aria-controls="activePanel === 'ai' ? 'app-utility-pane' : undefined"
            @click="emit('toggle', 'ai')"
          >
            <span class="i-carbon-chat-bot h-4 w-4" aria-hidden="true" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          {{ assistantTooltip }}
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger as-child>
          <Button
            ref="tasksButton"
            type="button"
            variant="ghost"
            size="icon"
            class="text-muted-foreground shrink-0 h-8 w-8 relative aria-expanded:text-primary-text aria-expanded:bg-secondary"
            :aria-label="t('aside.tasks')"
            :aria-expanded="activePanel === 'tasks'"
            :aria-controls="activePanel === 'tasks' ? 'app-utility-pane' : undefined"
            @click="emit('toggle', 'tasks')"
          >
            <span class="i-carbon-list-boxes h-4 w-4" aria-hidden="true" />
            <span
              v-if="transferStore.taskCount > 0"
              class="text-caption text-foreground font-medium px-1 border border-border rounded-full bg-secondary flex h-4 min-w-4 items-center right-0 top-0 justify-center absolute"
            >
              {{ transferStore.taskCount > 9 ? '9+' : transferStore.taskCount }}
            </span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          {{ t('aside.tasks') }}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  </div>
</template>
