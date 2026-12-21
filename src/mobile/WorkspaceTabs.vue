<script setup lang="ts">
import type { Session } from './session'
import { ChevronLeft, LoaderCircle, Plus, X } from 'lucide-vue-next'
import { nextTick, ref, watch } from 'vue'
import MySQL from '@/assets/images/database-icons/mysql-logo.svg'
import PostgreSQL from '@/assets/images/database-icons/postgresql-logo.svg'
import { Button } from '@/components/ui/button'
import { labels as m } from './messages'
import { engines } from './sql'

const props = defineProps<{ sessions: Session[], active: string }>()
const emit = defineEmits<{ select: [id: string], close: [id: string], open: [], back: [] }>()
const strip = ref<HTMLElement>()
function reveal(focus = false) {
  void nextTick(() => {
    const selected = strip.value?.querySelector<HTMLButtonElement>('[aria-selected=true]')
    selected?.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    if (focus)
      selected?.focus({ preventScroll: true })
  })
}
function select(index: number) {
  const count = props.sessions.length
  emit('select', props.sessions[(count + index) % count].connection.id)
  reveal(true)
}
watch(() => props.active, () => reveal(), { immediate: true })
defineExpose({
  focusActive: () => reveal(true),
})
</script>

<template>
  <header class="connection-tabs">
    <Button variant="ghost" :aria-label="m.back" @click="emit('back')">
      <ChevronLeft />
    </Button>
    <div ref="strip" class="tab-track" role="tablist" :aria-label="$t('pages.queries.workspace.tabs')">
      <div v-for="({ connection: c, tabs }, index) in sessions" :key="c.id" role="presentation" class="tab-item" :class="{ current: active === c.id }">
        <button
          :id="`connection-workspace-${c.id}`"
          class="tab-label ui-pressable"
          role="tab"
          :aria-label="c.name"
          :aria-description="[engines[c.engine], m[c.environment], c.host, m.readonly].join(' · ')"
          :aria-selected="active === c.id"
          :aria-controls="active === c.id ? 'query-workspace' : undefined"
          :tabindex="active === c.id ? 0 : -1"
          @click="select(index)"
          @keydown.left.prevent="select(index - 1)"
          @keydown.right.prevent="select(index + 1)"
          @keydown.home.prevent="select(0)"
          @keydown.end.prevent="select(sessions.length - 1)"
          @keydown.delete.prevent="emit('close', c.id)"
        >
          <LoaderCircle v-if="tabs.some(tab => tab.operation.busy.value)" class="animate-spin" :aria-label="m.pending" />
          <img v-else class="vendor" :src="c.engine === 'mysql' ? MySQL : PostgreSQL" alt="">
          <span><strong>{{ c.name }}</strong><small :class="{ danger: c.environment === 'prod' }">{{ m[c.environment] }} · {{ m.readonly }}</small></span>
        </button>
        <button class="tab-close ui-pressable" :aria-label="$t('pages.queries.workspace.close', { name: c.name })" @click="emit('close', c.id)">
          <X />
        </button>
      </div>
    </div>
    <Button variant="ghost" :aria-label="$t('pages.queries.selectConnection')" @click="emit('open')">
      <Plus />
    </Button>
  </header>
</template>
