<script setup lang="ts">
import type { QueryTab } from './session'
import type { ResultSet } from './sql'
import { ChevronLeft, ChevronRight, Copy, Pin } from 'lucide-vue-next'
import { computed, onMounted, ref, watch } from 'vue'
import PaginationControls from '@/components/pagination/PaginationControls.vue'
import { Button } from '@/components/ui/button'
import { usePagination } from '@/composables/pagination'
import { labels as m } from './messages'
import Sheet from './Sheet.vue'

const props = defineProps<{ state: QueryTab, result: ResultSet, wide: boolean }>()
const emit = defineEmits<{ edit: [] }>()
const state = computed(() => props.state)
const { currentPage, pageSize, pageCount, offset: start, setPage, setPageSize } = usePagination(computed(() => props.result.rows.length), { allowAll: true, maxPageSize: 1000 })
setPageSize(state.value.pageSize ?? 100)
setPage(state.value.page + 1)
const rows = computed(() => pageSize.value === 'all'
  ? props.result.rows
  : props.result.rows.slice(start.value, start.value + pageSize.value))
const fields = computed(() => props.result.columns.map((c, i) => ({ ...c, i })))
const order = computed(() =>
  [
    fields.value[state.value.frozen],
    ...fields.value.filter(f => f.i !== state.value.frozen),
  ].filter(
    Boolean,
  ),
)
const summary = computed(() => [...fields.value].sort((a, b) => rank(a.name) - rank(b.name)).slice(0, 3))
const scroll = ref<HTMLElement>()
const copied = ref<number>()
const copyError = ref(false)
function rank(name: string) {
  return /^(?:id|key|name|title|status|created_at)$/i.test(name)
    ? 0
    : 1
}
function display(v: string | null) {
  return v === null
    ? 'NULL'
    : v === ''
      ? m.value.blank
      : v
}
async function copy(i: number, value: string | null) {
  copied.value = undefined
  copyError.value = false
  try {
    await navigator.clipboard.writeText(value ?? 'NULL')
    copied.value = i
  }
  catch {
    copyError.value = true
  }
}
function record() {
  if (!scroll.value)
    return
  state.value.scroll = scroll.value.scrollTop
  state.value.left = scroll.value.scrollLeft
}
function restore() {
  scroll.value?.scrollTo(state.value.left, state.value.scroll)
}
watch([currentPage, pageSize], ([page, size]) => {
  state.value.page = page - 1
  state.value.pageSize = size
  scroll.value?.scrollTo(0, 0)
}, { flush: 'sync' })
function close() {
  state.value.selected = undefined
  copyError.value = false
  copied.value = undefined
}
defineExpose({ close })
onMounted(restore)
watch(() => props.wide, restore, { flush: 'post' })
</script>

<template>
  <section class="column fill results">
    <PaginationControls class="pager" :current-page="currentPage" :page-size="pageSize" :page-count="pageCount" allow-all :max-page-size="1000" @page-change="setPage" @page-size-change="setPageSize">
      <Button v-if="!wide" variant="ghost" :aria-label="$t('common.buttons.edit')" @click="emit('edit')">
        <ChevronLeft />SQL
      </Button>
      <small class="grow" role="status">{{ m.rows }} · {{ result.rows.length ? `${start + 1}–${start + rows.length} / ` : ''
      }}{{ result.rows.length }}{{ result.truncated ? '+' : '' }}</small>
    </PaginationControls>
    <code v-if="state.executed && state.executed !== state.resultSql" class="executed inset">{{ state.executed }}</code>
    <small v-if="result.truncated" class="inset">{{ m.limited }}</small>
    <div ref="scroll" class="scroll grid-scroll" @scroll="record">
      <p v-if="!rows.length" class="hint pad">
        {{ m.empty }}
      </p>
      <table v-else-if="wide">
        <thead>
          <tr>
            <th v-for="f in order" :key="f.i" scope="col">
              <button
                class="line ui-pressable"
                :aria-label="`${m.freeze} ${f.i + 1} ${f.name}`"
                :aria-pressed="f.i === state.frozen"
                @click="state.frozen = f.i"
              >
                <Pin /><span>{{ f.name }}</span>
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, i) in rows" :key="start + i">
            <td v-for="f in order" :key="f.i">
              <button
                class="ui-pressable"
                :class="{ placeholder: !row[f.i] }"
                @click="state.selected = start + i"
              >
                {{ display(row[f.i]).slice(0, 160) }}
              </button>
            </td>
          </tr>
        </tbody>
      </table>
      <template v-else>
        <button
          v-for="(row, i) in rows"
          :key="start + i"
          class="line option result ui-pressable"
          @click="state.selected = start + i"
        >
          <small>{{ start + i + 1 }}</small>
          <span class="grow">
            <span v-for="f in summary" :key="f.i" class="preview"><small>{{ f.name }}</small> {{ display(row[f.i]).slice(0, 160) }}</span>
          </span>
          <ChevronRight />
        </button>
      </template>
    </div>
  </section>
  <Sheet
    v-if="state.selected !== undefined"
    full
    :title="`${m.row} ${state.selected + 1}`"
    @dismiss="close"
  >
    <div class="scroll pad">
      <div v-for="f in fields" :key="f.i" class="field">
        <div class="line">
          <strong class="grow">{{ f.i + 1 }} · {{ f.name }}<small>{{ f.kind }}</small></strong>
          <Button
            variant="outline"
            :aria-label="`${$t('common.copy')} ${f.i + 1} ${f.name}`"
            @click="copy(f.i, result.rows[state.selected!][f.i])"
          >
            <Copy /><span v-if="copied === f.i" role="status">{{ $t('common.copied') }}</span>
          </Button>
        </div>
        <pre :class="{ placeholder: !result.rows[state.selected][f.i] }">{{
          display(result.rows[state.selected][f.i])
        }}</pre>
      </div>
    </div>
    <p v-if="copyError" class="inset" role="alert">
      {{ m.copyError }}
    </p>
  </Sheet>
</template>
