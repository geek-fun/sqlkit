<script setup lang="ts">
import type { Entry } from './engine'
import type { WorkspaceRecord } from './records'
import type { ServerConnection } from '@/store'
import { Cloud, RefreshCw } from 'lucide-vue-next'
import { computed, defineAsyncComponent, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { buildSelectTopN } from '@/common/selectQuery'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/composables/useNotifications'
import { accountPage } from '@/mobile/account'
import {
  useAccountStore,
  useConnectionStore,
  useHistoryStore,
  useTabStore,
} from '@/store'
import { recoveryCode } from './crypto'
import { localFile, localProfile, previewConnection } from './records'
import RecoveryControls from './RecoveryControls.vue'
import { useSyncSession } from './session'

const ServerFormDialog = defineAsyncComponent(() => import('@/components/connections/ServerFormDialog.vue'))

const { t } = useI18n()
const label = (key: string) => t(`workspaceSync.${key}`)
const router = useRouter()
const account = useAccountStore()
const connections = useConnectionStore()
const tabs = useTabStore()
const sync = useSyncSession()
const profileOpen = ref(false)
const profile = ref<ServerConnection>()
const expanded = ref(false)
const code = ref('')
const generated = ref('')
const selected = ref('')
const draft = ref<WorkspaceRecord>()
const source = ref<Entry>()
const openedTabId = ref<string>()
const reference = ref<string>()
const resolve = ref<Entry>()
const history = ref<{ id: string, entries: Entry[], next: number }>()
const confirm = ref<{ label: string, apply: () => void }>()
const historyStore = useHistoryStore()
const includeHistory = ref(false)
const selectedHistory = ref('')
const options = computed(() => connections.connections)
const savedConnections = computed(
  () => sync.view?.entries.filter(e => e.item?.kind === 'connection') ?? [],
)
const savedName = (id: string) =>
  savedConnections.value.find(e => e.id === id)?.item?.name ?? label('dependency')
const chooseHistory = () => {
  const h = historyStore.entries.find(r => r.id === selectedHistory.value)
  if (!includeHistory.value || !h)
    return
  importRecord({
    kind: 'history',
    database: h.database ?? '',
    name: new Date(h.timestamp).toISOString(),
    text: h.sql,
  }, `history/${h.id}`)
}
const connection = computed(() => options.value.find(c => String(c.id) === selected.value))
const canQuery = computed(() => {
  const tab = tabs.activeTab
  return !!tab && !tab.tableView && !tab.erDiagram && !tab.listingTab && !!tab.content.trim()
})

const error = computed(() => {
  const labels: Record<string, string> = {
    account_storage: 'full',
    4002: 'auth',
    5042: 'auth',
    5201: 'auth',
    5104: 'paid',
    5200: 'unavailable',
    5205: 'unavailable',
    5204: 'full',
    storage: 'full',
    key: 'wrong',
    invalid: 'invalid',
    unknown: 'unknown',
    unsafe: 'invalid',
    large: 'invalid',
    pending: 'pending',
    dependency: 'dependency',
    5206: 'changed',
    different: 'changed',
    changed: 'changed',
    5202: 'changed',
  }
  if (sync.error === '4290')
    return t('mobileAccount.slow')
  if (sync.error === 'locked')
    return t('mobileAccount.storage')
  return sync.error
    ? label(labels[sync.error] ?? 'offline')
    : ''
})
function reset() {
  draft.value = undefined
  source.value = undefined
  openedTabId.value = undefined
  reference.value = undefined
  resolve.value = undefined
  confirm.value = undefined
  history.value = undefined
  code.value = ''
  generated.value = ''
}
watch(
  () => sync.generation,
  () => {
    reset()
    expanded.value = false
    selected.value = ''
    profileOpen.value = false
    profile.value = undefined
    includeHistory.value = false
    selectedHistory.value = ''
  },
  { flush: 'sync' },
)
async function toggle() {
  expanded.value = !expanded.value
  reset()
  if (expanded.value) {
    if (!connections.connections.length)
      void connections.fetchConnections()
    selected.value ||= connections.activeConnectionId ?? ''
    if (!sync.view)
      await sync.inspect()
  }
}
function begin() {
  try {
    generated.value = recoveryCode()
  }
  catch {
    sync.error = '5200'
  }
}
async function unlock() {
  if (!(generated.value || code.value).trim())
    return
  const create = !!generated.value
  await sync.unlock((generated.value || code.value).trim(), create)
  if (sync.view)
    reset()
}
function importRecord(record: WorkspaceRecord, local?: string) {
  reset()
  void sync.run(async (client) => {
    const version = sync.generation
    const prior = local
      ? await client.linked(local)
      : undefined
    if (version !== sync.generation)
      return
    if (prior?.item && prior.item.kind !== record.kind)
      throw Error('changed')
    source.value = prior
    reference.value = local
    if (record.kind === 'connection' && prior?.item?.kind === 'connection')
      record.group = prior.item.group
    if (record.kind !== 'connection') {
      const con
        = record.kind === 'history'
          ? undefined
          : record.kind === 'favorite'
            ? connection.value
            : connections.connections.find(c => c.id === tabs.activeTab?.connectionId)
      const link = con?.id !== undefined
        ? await client.linked(`connection/${con.id}`, true)
        : undefined
      if (version !== sync.generation)
        return
      if (link?.item?.kind === 'connection')
        record.connectionId = link.id
      else if (prior?.item && prior.item.kind !== 'connection')
        record.connectionId = prior.item.connectionId
    }
    draft.value = record
  })
}
function preview() {
  const c = connection.value
  if (!c?.id)
    return
  importRecord(previewConnection(c), `connection/${c.id}`)
}
function favorite() {
  const c = connection.value
  if (!c?.id)
    return
  const active = tabs.activeTab
  const table = active?.connectionId === c.id
    ? active.tableView
    : undefined
  const database = table?.database ?? connections.currentDatabases[c.id] ?? (localFile(c.type)
    ? ''
    : c.database) ?? ''
  const text = table
    ? [table.schema, table.tableName].filter(Boolean).join('.')
    : ''
  importRecord({
    kind: 'favorite',
    name: text || database,
    database,
    text,
  })
}
function query(kind: 'query' | 'snippet' | 'template' = 'query') {
  const tab = tabs.activeTab
  if (!tab || !canQuery.value)
    return
  const linked = tab.syncSource
  if (kind === 'query' && tab.syncOwner === account.userId && linked) {
    const previous = sync.view?.entries.find(item => item.id === linked.id && item.operation === linked.operation)
    if (previous?.item?.kind === 'query') {
      edit(previous)
      openedTabId.value = tab.id
      draft.value = { ...previous.item, text: tab.content }
      return
    }
    // Preserve a newer remote revision. An outdated tab can only create a copy.
  }
  importRecord({
    kind,
    name: tab.name.split(/[\\/]/).pop() ?? '',
    text: tab.content,
    database: tab.database ?? '',
  }, kind === 'query' && tab.filePath
    ? `file/${tab.filePath}`
    : undefined)
}

function edit(row: Entry, copy = false, conflict = false) {
  if (!row.item)
    return
  reset()
  source.value = copy ? undefined : row
  resolve.value = conflict ? row : undefined
  draft.value = { ...row.item }
}
function save() {
  const value = draft.value
  if (value) {
    void sync.change(async (client) => {
      const version = sync.generation
      const tab = tabs.tabs.find(t => t.id === openedTabId.value)
      const saved = await client.save(value, source.value, resolve.value, reference.value)
      if (version !== sync.generation)
        return
      if (tab && value.kind === 'query' && value.text === tab.content) {
        tab.syncSource = saved
        tab.hasUnsavedChanges = false
      }
      reset()
    })
  }
}
function versions(id: string, before = 0) {
  void sync.run(async (client) => {
    const version = sync.generation
    const page = await client.history(id, before)
    if (sync.generation !== version)
      return
    const previous = before && history.value?.id === id
      ? history.value.entries
      : []
    history.value = {
      id,
      ...page,
      entries: [
        ...previous,
        ...page.entries,
      ],
    }
  })
}
function openLocal(row: Entry) {
  const item = row.item
  if (!item)
    return
  if (item.kind === 'connection') {
    profile.value = localProfile(item)
    profileOpen.value = true
  }
  else if (item.kind === 'favorite') {
    const parts = item.text.split('.')
    const name = parts.pop() ?? ''
    const sql = name
      ? buildSelectTopN({ name }, parts.join('.'), 100, connection.value?.type)
      : ''
    openText(sql, item.database)
  }
  else {
    openText(item.text, item.database, item.kind === 'query'
      ? row
      : undefined)
  }
}
async function saveProfile(value: ServerConnection) {
  const result = await connections.saveConnection(value)
  if (!result.success)
    toast.error(t('pages.connections.saveFailed'), { description: result.message })
}
function openText(text: string, database?: string, row?: Entry) {
  const id = connection.value?.id
  if (!id || !sync.view)
    return
  accountPage.value = null
  connections.setActiveConnection(id)
  const target = connection.value && !localFile(connection.value.type)
    ? database || undefined
    : undefined
  tabs.openSyncedQuery(id, text, account.userId, target, row
    ? { id: row.id, operation: row.operation }
    : undefined)
  void router.push('/queries')
}

function ask(title: string, apply: () => void) {
  confirm.value = { label: title, apply }
}
function accept() {
  const action = confirm.value
  confirm.value = undefined
  action?.apply()
}
</script>

<template>
  <section class="workspace-sync text-sm pt-3 border-t border-border gap-3 grid min-w-0">
    <div class="flex flex-wrap gap-2 items-center">
      <Button variant="outline" :aria-expanded="expanded" @click="toggle">
        <Cloud class="mr-2 h-4 w-4" />
        {{ label('title') }}
      </Button>
      <span v-if="sync.view" class="text-xs text-muted-foreground">
        {{ label('pending') }} {{ sync.view.pending }} · {{ label('conflict') }}
        {{ sync.view.conflicts.length }}
      </span>
      <RefreshCw
        v-if="sync.busy"
        class="h-4 w-4 animate-spin"
        role="status"
        :aria-label="label('refresh')"
      />
    </div>
    <p v-if="error" role="alert" class="text-xs text-destructive-text">
      {{ error }}
    </p>
    <fieldset v-if="expanded" :disabled="sync.busy" class="gap-3 grid min-w-0">
      <p class="text-muted-foreground break-words">
        {{ label('intro') }}
      </p>
      <details v-if="!sync.view && !sync.copy" class="text-xs text-muted-foreground">
        <summary class="py-1 cursor-pointer">
          {{ label('backups') }} · {{ label('keys') }}
        </summary>
        <div class="py-1 gap-1 grid break-words">
          <p>{{ label('paid') }} · SqlKit (macOS, Windows, Linux, iOS, Android, HarmonyOS)</p>
          <p>{{ label('review') }}</p>
          <p>{{ label('historyNote') }}</p>
          <p>{{ label('keyNote') }}</p>
          <p>{{ label('deviceNote') }}</p>
          <p>{{ label('backupNote') }}</p>
          <p>{{ label('title') }} → {{ label('lock') }} / {{ label('clear') }}</p>
        </div>
      </details>
      <RecoveryControls />
      <template v-if="!sync.view">
        <template v-if="sync.copy || sync.status?.space">
          <label class="gap-1 grid">
            {{ label('key') }}
            <Input
              v-model="code"
              type="password"
              autocomplete="off"
              autocapitalize="none"
              spellcheck="false"
              @keydown.enter.prevent="unlock"
            />
          </label>
          <Button :disabled="!code.trim()" @click="unlock">
            {{ label('unlock') }}
          </Button>
        </template>
        <template v-else-if="generated">
          <label class="gap-1 grid">
            {{ label('key') }}
            <textarea
              :value="generated"
              readonly
              spellcheck="false"
              class="font-mono p-2 border rounded-md bg-background select-text break-all"
            />
          </label>
          <p>{{ label('warning') }}</p>
          <Button class="h-auto min-h-9 whitespace-normal" @click="unlock">
            {{ label('enable') }}
          </Button>
          <Button variant="outline" @click="reset">
            {{ t('common.buttons.cancel') }}
          </Button>
        </template>
        <template v-else-if="sync.status">
          <p v-if="!sync.status.cloudExpiresAt">
            {{ label('paid') }}
          </p>
          <p v-else-if="sync.status.readOnly">
            {{ label('unavailable') }}
          </p>
          <Button v-else @click="begin">
            {{ label('start') }}
          </Button>
        </template>
        <Button v-if="!sync.status || sync.error" variant="outline" @click="sync.inspect">
          {{ t('common.buttons.retry') }}
        </Button>
      </template>
      <template v-else>
        <div class="flex flex-wrap gap-2 items-center">
          <span class="text-xs text-muted-foreground">
            {{ label('last') }} ·
            {{ sync.view.lastSync ? new Date(sync.view.lastSync).toLocaleString() : '—' }}
          </span>
          <Button size="sm" variant="outline" @click="sync.sync">
            {{ label('refresh') }}
          </Button>
          <Button size="sm" variant="outline" @click="sync.lock">
            {{ label('lock') }}
          </Button>
        </div>
        <p class="text-xs text-muted-foreground">
          {{ label('review') }}
        </p>
        <select
          v-model="selected"
          class="p-2 border border-input rounded-md bg-background min-w-0 w-full"
          :aria-label="label('choose')"
        >
          <option value="">
            {{ label('choose') }}
          </option>
          <option v-for="c in options" :key="c.id" :value="String(c.id)">
            {{ c.name }} · {{ c.type }}
          </option>
        </select>
        <div v-if="!draft" class="flex flex-wrap gap-2">
          <Button variant="outline" :disabled="!connection" @click="preview">
            {{ label('import') }}
          </Button>
          <Button variant="outline" :disabled="!canQuery" @click="query()">
            {{ label('query') }}
          </Button>
          <Button variant="outline" :disabled="!connection" @click="favorite">
            {{ label('favorite') }}
          </Button>
          <Button
            v-for="k in ['template', 'snippet'] as const"
            :key="k"
            variant="outline"
            :disabled="!canQuery"
            @click="query(k)"
          >
            {{ label(k) }}
          </Button>
          <label class="text-xs flex gap-2 items-center">
            <input
              v-model="includeHistory"
              type="checkbox"
              @change="selectedHistory = ''"
            >
            {{ label('historyNote') }}
          </label>
          <template v-if="includeHistory">
            <select
              v-model="selectedHistory"
              class="p-2 border rounded-md bg-background min-w-0 w-full"
              :aria-label="label('historyNote')"
            >
              <option value="" disabled>
                {{ label('historyNote') }}
              </option>
              <option
                v-for="h in historyStore.sortedEntries"

                :key="h.id"
                :value="h.id"
              >
                {{ h.connectionName }} · {{ h.sql.slice(0, 60) }}
              </option>
            </select>
            <Button variant="outline" :disabled="!selectedHistory" @click="chooseHistory">
              {{ label('query') }}
            </Button>
          </template>
          <Button
            v-if="sync.view.entries.some(e => e.item?.kind === 'history')"
            variant="ghost"
            @click="ask(label('purge'), sync.purgeHistory)"
          >
            {{ label('purge') }}
          </Button>
        </div>
        <div v-else class="p-3 border border-border rounded-md gap-2 grid min-w-0">
          <details v-if="source && reference" class="min-w-0">
            <summary class="cursor-pointer break-all">
              {{ t('common.buttons.edit') }} · {{ source.item?.name }}
            </summary>
            <pre class="text-xs whitespace-pre-wrap break-all">{{
              JSON.stringify(source.item, null, 2)
            }}</pre>
          </details>
          <label>
            {{ label('name') }}
            <Input v-model="draft.name" />
          </label>
          <template v-if="draft.kind === 'connection'">
            <span>{{ draft.engine }} · TLS {{ draft.ssl }}</span>
            <label>
              {{ label('group') }}
              <Input v-model="draft.group" />
            </label>
            <template v-if="!localFile(draft.engine)">
              <label>{{ t('components.serverForm.labels.database') }}<Input v-model="draft.database" /></label>

              <label>
                {{ t('components.serverForm.labels.host') }}
                <Input v-model="draft.host" autocapitalize="none" spellcheck="false" />
              </label>
              <label>
                {{ t('components.serverForm.labels.port') }}
                <Input v-model.number="draft.port" type="number" min="1" max="65535" />
              </label>
            </template>
          </template>
          <template v-else>
            <label>
              {{ t('components.serverForm.labels.database') }}
              <Input v-model="draft.database" />
            </label>
            <label>
              {{ label('choose') }}
              <select
                v-model="draft.connectionId"
                class="p-2 border rounded-md bg-background w-full"
              >
                <option :value="undefined">—</option>
                <option v-for="c in savedConnections" :key="c.id" :value="c.id">
                  {{ c.item?.name }}
                </option>
              </select>
            </label>
            <label v-if="draft.kind === 'favorite'">{{ label('table') }}<Input v-model="draft.text" /></label>
            <textarea
              v-if="draft.kind !== 'favorite'"
              v-model="draft.text"
              aria-label="SQL"
              rows="7"
              class="font-mono p-2 border rounded-md bg-background w-full"
              autocapitalize="none"
              spellcheck="false"
            />
            <Button
              v-if="source && canQuery && draft.kind !== 'favorite'"
              variant="outline"
              @click="draft.text = tabs.activeTab?.content ?? ''"
            >
              {{ label('query') }}
            </Button>
          </template>
          <div class="flex flex-wrap gap-2">
            <Button
              v-if="reference && source"
              variant="outline"
              @click="
                source = undefined;
                reference = undefined;
              "
            >
              {{ label('copy') }}
            </Button>
            <Button @click="save">
              {{ t('common.buttons.save') }}
            </Button>
            <Button variant="outline" @click="reset">
              {{ t('common.buttons.cancel') }}
            </Button>
          </div>
        </div>
        <template v-if="!draft">
          <div
            v-for="localEdit in sync.view.edits"
            :key="localEdit.id"
            class="pt-2 border-t gap-2 grid min-w-0"
          >
            <strong>{{ label('localDraft') }}</strong>
            <p class="text-xs break-all">
              {{ localEdit.text.slice(0, 80) }}
            </p>
            <div class="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                :disabled="!connection"
                @click="openText(localEdit.text)"
              >
                {{ label('open') }}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                @click="ask(label('discard'), () => sync.dropEdit(localEdit.id))"
              >
                {{ label('discard') }}
              </Button>
            </div>
          </div>
          <div
            v-for="r in sync.view.conflicts"
            :key="r.operation"
            class="p-2 border border-border flex flex-wrap gap-2 items-center"
          >
            <strong>{{ label('conflict') }} · {{ r.item?.name ?? label('removed') }}</strong>
            <Button v-if="r.item" variant="outline" @click="edit(r, true, true)">
              {{ label('copy') }}
            </Button>
            <Button
              variant="ghost"
              @click="ask(label('discard'), () => sync.change(client => client.discard(r)))"
            >
              {{ label('discard') }}
            </Button>
          </div>
          <div
            v-for="row in sync.view.entries"
            :key="row.id"
            class="pt-2 border-t border-border gap-2 grid min-w-0"
          >
            <strong class="break-all">
              {{ row.item?.name ?? (row.deleted ? label('removed') : label('unknown')) }}
              <small v-if="!row.item" class="text-muted-foreground">
                {{ row.id.slice(0, 8) }} · {{ row.time && new Date(row.time).toLocaleString() }}
              </small>
            </strong>
            <small v-if="row.item?.kind === 'connection'" class="text-muted-foreground break-all">
              <span v-if="row.item.group">{{ row.item.group }} ·</span>
              {{ row.item.engine }} · {{ row.item.host }}:{{ row.item.port }}
            </small>
            <small
              v-if="row.item && row.item.kind !== 'connection'"
              class="text-muted-foreground break-all"
            >
              {{ row.item.kind === 'query' ? 'SQL' : row.item.kind === 'history' ? t('pages.history.title') : label(row.item.kind) }} ·
              {{ row.item.connectionId ? savedName(row.item.connectionId) : '' }} ·
              {{ row.item.database }} · {{ row.item.text.slice(0, 80) }}
            </small>
            <div class="flex flex-wrap gap-2">
              <template v-if="row.item">
                <Button variant="outline" size="sm" :disabled="row.pending" @click="edit(row)">
                  {{ t('common.buttons.edit') }}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  :disabled="row.item.kind !== 'connection' && !connection"
                  @click="openLocal(row)"
                >
                  {{ label(row.item.kind === 'connection' ? 'local' : 'open') }}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  :disabled="row.pending"
                  @click="
                    ask(`${t('common.buttons.delete')} · ${row.item?.name}`, () =>
                      sync.change(client => client.save(null, row)),
                    )
                  "
                >
                  {{ t('common.buttons.delete') }}
                </Button>
              </template>
              <Button
                v-if="row.version"
                variant="ghost"
                size="sm"
                @click="history?.id === row.id ? (history = undefined) : versions(row.id)"
              >
                {{ label('history') }}
              </Button>
            </div>
            <div v-if="history?.id === row.id" class="gap-1 grid">
              <div
                v-for="r in history.entries"
                :key="r.version"
                class="flex flex-wrap gap-2 items-center"
              >
                <small>
                  {{ new Date(r.time).toLocaleString() }} · {{ r.item?.name ?? label('removed') }}
                </small>
                <Button v-if="r.item" variant="outline" size="sm" @click="edit(r, true)">
                  {{ label('copy') }}
                </Button>
              </div>
              <Button v-if="history.next" variant="ghost" @click="versions(row.id, history.next)">
                {{ label('more') }}
              </Button>
            </div>
          </div>
        </template>
        <ServerFormDialog v-model:open="profileOpen" :connection="profile ?? null" @save="saveProfile" />
      </template>
      <div v-if="confirm" role="alert" class="p-3 border rounded-md gap-2 grid">
        <strong class="break-all">{{ confirm.label }}</strong>
        <div class="flex gap-2">
          <Button variant="destructive" @click="accept">
            {{ t('common.buttons.confirm') }}
          </Button>
          <Button variant="outline" @click="confirm = undefined">
            {{ t('common.buttons.cancel') }}
          </Button>
        </div>
      </div>
      <div v-else class="flex flex-wrap gap-2">
        <Button
          v-if="sync.copy"
          size="sm"
          variant="ghost"
          @click="ask(label('forget'), sync.prepareClear(false))"
        >
          {{ label('forget') }}
        </Button>
        <Button
          v-if="sync.view"
          variant="ghost"
          size="sm"
          class="text-destructive"
          :disabled="
            !!sync.view.pending || !!sync.view.conflicts.length || !!sync.view.edits.length
          "
          @click="ask(label('clear'), sync.prepareClear(true))"
        >
          {{ label('clear') }}
        </Button>
      </div>
    </fieldset>
  </section>
</template>

<style scoped>
.workspace-sync :deep(button) {
  max-width: 100%;
  height: auto;
  min-height: 2rem;
  white-space: normal;
  overflow-wrap: anywhere;
}
@media (pointer: coarse) {
  .workspace-sync :deep(button),
  .workspace-sync :deep(input),
  .workspace-sync select {
    min-height: 44px;
  }
}
</style>
