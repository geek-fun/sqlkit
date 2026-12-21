<script setup lang="ts">
import type { QueryTab, Session } from './session'
import { PanelsTopLeft, Plus, X } from 'lucide-vue-next'
import { computed, nextTick, ref } from 'vue'
import QueryTabStrip from '@/components/database-browser/QueryTabs.vue'
import { Button } from '@/components/ui/button'
import { labels as m } from './messages'
import { activeTab, addTab, closeTab, databaseState, selectTab } from './session'
import Sheet from './Sheet.vue'

const props = defineProps<{ session: Session, compact: boolean }>()
const strip = ref<InstanceType<typeof QueryTabStrip>>()
const picker = ref(false)
const closing = ref<QueryTab>()
const current = computed(() => activeTab(props.session))
const tabs = computed(() => props.session.tabs)
function label(tab: QueryTab) {
  return `SQL ${tab.id} · ${tab.database}`
}
const descriptors = computed(() => tabs.value.map(tab => ({
  id: String(tab.id),
  name: `SQL ${tab.id}`,
  database: tab.database,
  isExecuting: tab.operation.busy.value,
  hasUnsavedChanges: Boolean(tab.sql.trim()) && !databaseState(props.session, tab.database).favorites.includes(tab.sql),
  error: tab.operation.error.value && m.value[tab.operation.error.value],
})))
const byId = (id: string) => tabs.value.find(tab => String(tab.id) === id)!
const focus = () => nextTick(() => strip.value?.$el.querySelector('[aria-selected=true]')?.focus({ preventScroll: true }))
function choose(tab: QueryTab) {
  picker.value = false
  selectTab(props.session, tab)
  void focus()
}
function create() {
  picker.value = false
  addTab(props.session)
  void focus()
}
function remove(tab: QueryTab) {
  closing.value = undefined
  closeTab(props.session, tab)
  void focus()
}
function requestClose(tab: QueryTab) {
  if (tab.operation.busy.value || (tab.sql.trim() && !databaseState(props.session, tab.database).favorites.includes(tab.sql)))
    closing.value = tab
  else remove(tab)
}
function dismiss() {
  if (closing.value)
    closing.value = undefined
  else if (picker.value)
    picker.value = false
  else return false
  return true
}
function cycle(delta: number) {
  const index = tabs.value.indexOf(current.value)
  choose(tabs.value[(index + delta + tabs.value.length) % tabs.value.length])
}
defineExpose({
  dismiss,
  cycle,
  create,
  close: () => requestClose(current.value),
})
</script>

<template>
  <QueryTabStrip
    v-if="!compact" ref="strip" :touch-label="m.tabs" :tabs="descriptors" :active-tab-id="String(current.id)"
    @new="create" @select="choose(byId($event))" @close="requestClose(byId($event))"
  >
    <Button v-if="tabs.length > 1" variant="ghost" :aria-label="m.tabs" @click="picker = true">
      <PanelsTopLeft />
    </Button>
  </QueryTabStrip>
  <Button v-else variant="ghost" class="compact-tabs" :aria-label="m.tabs" @click="picker = true">
    <PanelsTopLeft /><span>{{ label(current) }}</span>
  </Button>
  <Sheet v-if="picker" :title="m.tabs" @dismiss="dismiss">
    <div class="scroll pad">
      <Button variant="outline" @click="create">
        <Plus />{{ $t('components.queryTabs.new') }}
      </Button>
      <div v-for="tab in tabs" :key="tab.id" class="line">
        <button class="option ui-pressable tab-preview grow" :aria-pressed="tab === current" @click="choose(tab)">
          <strong>{{ label(tab) }}</strong>
          <small>{{ tab.sql || $t('components.queryTabs.new') }}</small>
        </button>
        <Button variant="ghost" :aria-label="`${$t('common.buttons.close')} ${label(tab)}`" @click="requestClose(tab)">
          <X />
        </Button>
      </div>
    </div>
  </Sheet>
  <Sheet v-if="closing" :title="$t('components.queryTabs.closeDialog.title')" @dismiss="dismiss">
    <div class="scroll pad stack">
      <p>{{ $t('components.queryTabs.closeDialog.message', { name: label(closing) }) }}</p>
      <div class="line">
        <Button variant="outline" class="grow" @click="dismiss">
          {{ $t('common.buttons.cancel') }}
        </Button>
        <Button variant="destructive" class="grow" @click="remove(closing)">
          {{ $t('components.queryTabs.closeDialog.discard') }}
        </Button>
      </div>
    </div>
  </Sheet>
</template>
