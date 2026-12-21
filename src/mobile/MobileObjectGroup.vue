<script setup lang="ts">
import type { Session } from './session'
import type { ResultSet } from './sql'
import type { Group } from '@/components/sidebar/schemaGroups'
import { computed, watch } from 'vue'
import { filterItems } from '@/components/sidebar/filterItems'
import TreeGroup from '@/components/sidebar/TreeGroup.vue'
import TreeObjectButton from '@/components/sidebar/TreeObjectButton.vue'
import { Button } from '@/components/ui/button'
import { labels as m } from './messages'
import { databaseState } from './session'
import { quote, useOperation } from './sql'

const props = defineProps<{
  session: Session
  schema: string
  group: Group
  busy: boolean
  paused: boolean
}>()
const emit = defineEmits<{ insert: [sql: string] }>()
const tree = computed(() => props.session.tree)
const kind = props.group.name
const expandable = kind === 'tables' || kind === 'views'
const open = computed(() => tree.value.openGroups[kind] ?? kind === 'tables')
const data = computed(() => tree.value.objects[kind])
const selected = computed(() => tree.value.relation?.group === kind
  ? tree.value.relation.name
  : undefined)
const rows = (result?: ResultSet) => (result?.rows ?? []).filter((row): row is [string, ...(string | null)[]] => !!row[0])
const objects = computed(() => rows(data.value).map(([name, type]) => ({ name, object_type: type ?? undefined })))
const items = computed(() => filterItems(objects.value, tree.value.filter, item => item.name))
const columns = computed(() => rows(tree.value.columns))
const operation = useOperation()
const { busy: loading, error } = operation
const identifier = (name: string) => quote(props.session.connection.engine, name)
const insert = (name: string) => emit('insert', `${identifier(props.schema)}.${identifier(name)}`)

function toggle(value: boolean) {
  tree.value.openGroups[kind] = value
  if (!value && selected.value)
    tree.value.relation = undefined
}
function select(name: string) {
  if (!expandable)
    return insert(name)
  tree.value.columns = undefined
  tree.value.relation = selected.value === name
    ? undefined
    : { group: kind, name }
  databaseState(props.session, tree.value.database).columns = []
}

function load() {
  operation.cancel(false)
  error.value = undefined
  if (props.paused || !open.value)
    return
  const w = tree.value
  const target = { ...props.session.connection, database: w.database }
  const db = databaseState(props.session, w.database)
  const schema = props.schema
  if (!data.value) {
    void operation.run(target, { kind, schema }, (result) => {
      w.objects[kind] = result
      if (expandable) {
        db.tables = [
          ...rows(w.objects.tables),
          ...rows(w.objects.views),
        ].map(([name]) => name)
        if (selected.value && !objects.value.some(item => item.name === selected.value))
          w.relation = undefined
      }
    })
  }
  else if (selected.value && !w.columns) {
    void operation.run(target, { kind: 'columns', schema, table: selected.value }, (result) => {
      w.columns = result
      db.columns = rows(result).map(([name]) => name)
    })
  }
}
watch([
  open,
  () => props.paused,
  data,
  selected,
], load, { immediate: true })
</script>

<template>
  <TreeGroup
    class="object-group" :label="$t(`sidebar.groups.${kind}`)" :icon="group.icon" :icon-color="group.color"
    :count="data ? items.length : undefined" :open="open" @toggle="toggle"
  >
    <div v-for="item in items" :key="item.name">
      <div class="object-row flex items-center">
        <TreeObjectButton
          :group="group" :item="item" :aria-expanded="expandable ? selected === item.name : undefined"
          :disabled="!expandable && busy" @click="select(item.name)"
        >
          <span
            v-if="expandable" class="i-lucide-chevron-right shrink-0 h-3 w-3"
            :class="{ 'rotate-90': selected === item.name }" aria-hidden="true"
          />
          <template v-if="!expandable" #end>
            <span class="i-lucide-text-cursor-input ml-auto shrink-0 h-4 w-4" aria-hidden="true" />
          </template>
        </TreeObjectButton>
        <Button
          v-if="expandable" variant="ghost" size="icon" :aria-label="`${m.insert} ${item.name}`"
          :disabled="busy" @click="insert(item.name)"
        >
          <span class="i-lucide-text-cursor-input h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      <template v-if="selected === item.name">
        <button
          v-for="[name, type] in columns" :key="name" type="button"
          class="field-row ui-pressable text-left flex w-full items-center" :disabled="busy"
          :title="[name, type].join(' · ')" @click="emit('insert', identifier(name))"
        >
          <span class="i-lucide-columns-3 text-muted-foreground shrink-0 h-3.5 w-3.5" aria-hidden="true" />
          <span class="truncate">{{ name }}</span>
          <small class="ml-auto truncate">{{ type }}</small>
        </button>
        <small v-if="tree.columns && !columns.length">{{ m.empty }}</small>
        <small v-if="tree.columns?.truncated">{{ m.limited }}</small>
      </template>
    </div>
    <p v-if="loading" role="status">
      {{ m.pending }}
    </p>
    <div v-else-if="error" role="alert">
      {{ m[error] }}
      <Button variant="outline" @click="load">
        {{ $t('common.buttons.retry') }}
      </Button>
    </div>
    <small v-else-if="data && !items.length">{{ m.empty }}</small>
    <small v-if="data?.truncated">{{ m.limited }}</small>
  </TreeGroup>
</template>
