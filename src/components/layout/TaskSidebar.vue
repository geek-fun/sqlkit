<script setup lang="ts">
import type { BackgroundTask } from '@/types/transfer'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import TaskCard from '@/components/transfer/tasks/TaskCard.vue'
import { useTransferStore } from '@/store/transferStore'

const emit = defineEmits<{
  close: []
}>()

const { t } = useI18n()
const router = useRouter()
const transferStore = useTransferStore()

function handleGoToTask(task: BackgroundTask) {
  transferStore.openTask(task.id)
  emit('close')
  router.push({
    path: '/transfer',
    query: { tab: task.kind, taskId: task.id },
  })
}

function handleDismiss(taskId: string) {
  transferStore.removeTask(taskId)
}

function hasDismissable() {
  return transferStore.runningTasks.some(t => t.status === 'completed' || t.status === 'failed')
}
</script>

<template>
  <div class="task-sidebar-resizable">
    <!-- Header actions render in the utility pane title bar -->
    <Teleport to="#app-pane-header-actions" defer>
      <button
        v-if="hasDismissable()"
        class="ui-pressable header-icon-btn focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        :aria-label="t('transfer.tasks.clearCompleted')"
        :title="t('transfer.tasks.clearCompleted')"
        @click="transferStore.clearCompletedTasks()"
      >
        <span class="i-carbon-checkmark h-4 w-4" />
      </button>
    </Teleport>
    <div class="flex flex-col h-full">
      <!-- Task list -->
      <div class="p-4 flex-1 overflow-y-auto space-y-2">
        <div
          v-if="transferStore.runningTasks.length === 0"
          class="text-muted-foreground py-10 flex flex-col gap-3 items-center justify-center"
        >
          <div class="p-3 border border-border/40 rounded-full bg-muted/30">
            <span class="i-carbon-task-complete opacity-40 h-6 w-6 block" />
          </div>
          <span class="text-xs text-foreground/60 font-medium">{{ t('transfer.tasks.noTasks') }}</span>
        </div>

        <TransitionGroup v-else name="task-list" tag="div" class="space-y-2">
          <TaskCard
            v-for="task in transferStore.runningTasks"
            :key="task.id"
            :task="task"
            @go-to-task="handleGoToTask(task)"
            @dismiss="handleDismiss(task.id)"
          />
        </TransitionGroup>
      </div>
    </div>
  </div>
</template>

<style scoped>
.task-sidebar-resizable {
  height: 100%;
  display: flex;
  flex-direction: column;
  position: relative;
  background: hsl(var(--background));
}

.header-icon-btn {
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
  transition:
    background-color var(--motion-fast) ease-out,
    color var(--motion-fast) ease-out;
}

.header-icon-btn:hover {
  background: hsl(var(--muted));
  color: hsl(var(--foreground));
}

.task-list-enter-active {
  transition:
    opacity 160ms var(--motion-ease-out),
    transform 160ms var(--motion-ease-out);
}

.task-list-leave-active {
  transition:
    opacity 120ms ease-in,
    transform 120ms ease-in;
}

.task-list-enter-from,
.task-list-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

@media (prefers-reduced-motion: reduce) {
  .header-icon-btn,
  .task-list-enter-active,
  .task-list-leave-active {
    transition: none;
  }

  .task-list-enter-from,
  .task-list-leave-to {
    transform: none;
  }
}
</style>
