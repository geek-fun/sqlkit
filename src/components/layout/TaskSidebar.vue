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
    <!-- Header actions render in the window bar above the pane -->
    <Teleport to="#app-pane-header-actions" defer>
      <button
        v-if="hasDismissable()"
        class="header-icon-btn"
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

        <TaskCard
          v-for="task in transferStore.runningTasks"
          :key="task.id"
          :task="task"
          @go-to-task="handleGoToTask(task)"
          @dismiss="handleDismiss(task.id)"
        />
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
  transition: all 0.15s;
}

.header-icon-btn:hover {
  background: hsl(var(--muted));
  color: hsl(var(--foreground));
}
</style>
