<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { DbTypeIcon } from '@/components/database-browser'
import { Button } from '@/components/ui/button'
import { ConnectionStatus, useConnectionStore } from '@/store'

const props = defineProps<{
  ids: string[]
  activeId: string | null
}>()

const emit = defineEmits<{
  select: [id: string]
  close: [id: string]
}>()

const { t } = useI18n()
const connectionStore = useConnectionStore()
const statusLabels = {
  [ConnectionStatus.CONNECTED]: 'common.status.connected',
  [ConnectionStatus.CONNECTING]: 'common.status.connecting',
  [ConnectionStatus.DISCONNECTED]: 'common.status.disconnected',
  [ConnectionStatus.ERROR]: 'common.status.error',
}
const strip = ref<HTMLElement>()
const connections = computed(() => props.ids.flatMap((id) => {
  const connection = connectionStore.getConnectionById(id)
  if (!connection)
    return []

  const status = connectionStore.getConnectionStatus(id)
  return [
    {
      id,
      connection,
      connected: status === ConnectionStatus.CONNECTED,
      statusLabel: t(statusLabels[status]),
    },
  ]
}))

const tabId = (id: string) => `connection-workspace-${id}`
const activeButton = () => strip.value?.querySelector<HTMLButtonElement>('[aria-selected="true"]')

watch([
  () => props.activeId,
  strip,
], () => activeButton()?.scrollIntoView({ block: 'nearest', inline: 'nearest' }), { flush: 'post' })

const handleKeys = async (event: KeyboardEvent, index: number) => {
  const last = connections.value.length - 1
  const offsets: Record<string, number> = {
    ArrowLeft: index === 0
      ? last
      : index - 1,
    ArrowRight: index === last
      ? 0
      : index + 1,
    Home: 0,
    End: last,
  }
  const next = connections.value[offsets[event.key]]
  if (!next)
    return
  event.preventDefault()
  emit('select', next.id)
  await nextTick()
  activeButton()?.focus()
}

const focusActive = () => activeButton()?.focus()
defineExpose({ focusActive })
</script>

<template>
  <div
    v-if="connections.length"
    ref="strip"
    role="tablist"
    :aria-label="$t('pages.queries.workspace.tabs')"
    class="workspace-strip flex gap-1.5 h-full min-w-0 items-center overflow-x-auto"
  >
    <div
      v-for="({ id, connection, connected, statusLabel }, index) in connections"
      :key="id"
      role="presentation"
      class="group border rounded-lg flex shrink-0 h-8 max-w-52 items-center"
      :class="{
        'text-foreground border-primary bg-background': activeId === id,
        'text-muted-foreground hover:bg-accent hover:text-foreground': activeId !== id,
        'border-transparent bg-secondary': activeId !== id && connected,
        'border-input': activeId !== id && !connected,
        'border-dashed': !connected,
      }"
    >
      <button
        :id="tabId(id)"
        type="button"
        role="tab"
        :aria-selected="activeId === id"
        :aria-controls="activeId === id ? 'query-workspace' : undefined"
        :tabindex="activeId === id ? 0 : -1"
        :title="`${connection.name} · ${statusLabel}`"
        :aria-description="statusLabel"
        class="text-body pl-2.5 pr-1 rounded-md flex gap-1.5 h-full min-w-0 cursor-pointer items-center focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        :class="{ 'font-medium': activeId === id }"
        @click="emit('select', id)"
        @keydown="handleKeys($event, index)"
      >
        <DbTypeIcon :type="connection.type" :size="14" class="shrink-0" :class="{ grayscale: !connected }" aria-hidden="true" />
        <span class="truncate">{{ connection.name }}</span>
      </button>
      <Button
        variant="ghost"
        size="icon-xs"
        class="mr-1 shrink-0 focus-visible:opacity-100 group-hover:opacity-100"
        :class="activeId === id ? '' : 'opacity-0'"
        :aria-label="$t('pages.queries.workspace.close', { name: connection.name })"
        :title="$t('pages.queries.workspace.close', { name: connection.name })"
        @click="emit('close', id)"
      >
        <span class="i-lucide-x h-3.5 w-3.5" />
      </Button>
    </div>
  </div>
</template>

<style scoped>
.workspace-strip {
  scrollbar-width: none;
}
</style>
