<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { isMobile } from '@/mobile/platform'
import { ConnectionStatus, useConnectionStore } from '@/store'
import WorkspaceStrip from './WorkspaceStrip.vue'

const props = withDefaults(defineProps<{
  ids: string[]
  activeId: string | null
  defaultLeadWidth?: number
}>(), {
  defaultLeadWidth: 250,
})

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
const strip = ref<InstanceType<typeof WorkspaceStrip>>()
defineExpose({
  focusActive: () => strip.value?.focusActive(),
})
</script>

<template>
  <WorkspaceStrip
    ref="strip" :touch="isMobile" :connections="connections" :active-id="activeId" :default-lead-width="defaultLeadWidth"
    @select="emit('select', $event)" @close="emit('close', $event)"
  />
</template>
