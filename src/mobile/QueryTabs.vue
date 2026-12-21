<script setup lang="ts">
import type { QueryTab, Session } from './session'
import { AlertCircle, FileCode2, LoaderCircle, PanelsTopLeft, Plus, X } from 'lucide-vue-next'
import { computed, nextTick, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { labels as m } from './messages'
import { activeTab, addTab, closeTab, databaseState, selectTab } from './session'
import Sheet from './Sheet.vue'

const props = defineProps<{ session: Session, compact: boolean }>()
const strip = ref<HTMLElement>()
const picker = ref(false)
const closing = ref<QueryTab>()
const current = computed(() => activeTab(props.session))
const tabs = computed(() => props.session.tabs)
function label(tab: QueryTab) {
  return `SQL ${tab.id} · ${tab.database}`
}
function reveal(focus = false) {
  void nextTick(() => {
    const selected = strip.value?.querySelector<HTMLButtonElement>('[aria-selected=true]')
    selected?.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    if (focus)
      selected?.focus({ preventScroll: true })
  })
}
function choose(tab: QueryTab) {
  picker.value = false
  selectTab(props.session, tab)
  reveal(true)
}
function create() {
  picker.value = false
  addTab(props.session)
  reveal(true)
}
function remove(tab: QueryTab) {
  closing.value = undefined
  closeTab(props.session, tab)
  reveal(true)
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
watch([
  current,
  () => props.compact,
], () => reveal(), { immediate: true })
defineExpose({
  dismiss,
  cycle,
  create,
  close: () => requestClose(current.value),
})
</script>

<template>
  <div v-if="!compact" class="query-tabs">
    <div ref="strip" class="tab-track" role="tablist" :aria-label="m.tabs">
      <div v-for="tab in tabs" :key="tab.id" class="tab-item" :class="{ current: tab === current }" role="presentation">
        <button
          role="tab" class="ui-pressable tab-label" :aria-label="label(tab)"
          :aria-selected="tab === current" :tabindex="tab === current ? 0 : -1"
          @click="choose(tab)" @keydown.right.prevent="cycle(1)" @keydown.left.prevent="cycle(-1)"
          @keydown.home.prevent="choose(tabs[0])" @keydown.end.prevent="choose(tabs[tabs.length - 1])"
          @keydown.delete.prevent="requestClose(tab)"
        >
          <LoaderCircle v-if="tab.operation.busy.value" :aria-label="m.pending" class="animate-spin" />
          <AlertCircle v-else-if="tab.operation.error.value" class="danger" :aria-label="m[tab.operation.error.value]" />
          <FileCode2 v-else />
          <span>SQL {{ tab.id }}<small>{{ tab.database }}</small></span>
        </button>
        <button type="button" class="ui-pressable tab-close" :aria-label="`${$t('common.buttons.close')} ${label(tab)}`" @click="requestClose(tab)">
          <X />
        </button>
      </div>
    </div>
    <Button variant="ghost" :aria-label="$t('components.queryTabs.new')" @click="create">
      <Plus />
    </Button>
    <Button variant="ghost" :aria-label="m.tabs" @click="picker = true">
      <PanelsTopLeft />
    </Button>
  </div>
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
