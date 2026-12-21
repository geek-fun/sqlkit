<script setup lang="ts">
import type { Session } from './session'
import type { Connection, Engine, Profile } from './sql'
import type { WorkspaceOrder } from '@/common/workspaceTabs'
import type { DatabaseType } from '@/store/connectionStore'
import type { HistoryEntry } from '@/store/historyStore'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { RouterView, useRoute, useRouter } from 'vue-router'
import MySQL from '@/assets/images/database-icons/mysql-logo.svg'
import PostgreSQL from '@/assets/images/database-icons/postgresql-logo.svg'
import { readEditorPreferences } from '@/common/editorPreferences'
import { closeWorkspace, openWorkspace } from '@/common/workspaceTabs'
import FeatureRail from '@/components/layout/FeatureRail.vue'
import SignedOutAvatar from '@/components/layout/SignedOutAvatar.vue'
import WorkspaceStrip from '@/components/layout/WorkspaceStrip.vue'
import { Button } from '@/components/ui/button'
import { currentBcp47Locale, lang } from '@/lang'
import { ThemeType, useAppStore } from '@/store/appStore'
import { useHistoryStore } from '@/store/historyStore'
import ConnectionForm from './ConnectionForm.vue'
import { labels as m } from './messages'
import { addTab, clearWorkspace, drafts, newSession, openQuery, stopSession } from './session'
import Sheet from './Sheet.vue'
import { engines, newConnection, profileOf, restoreProfiles } from './sql'
import SqlWorkspace from './SqlWorkspace.vue'
import { useViewport } from './useViewport'

const props = defineProps<{ os: string }>()
const icons = { postgresql: PostgreSQL, mysql: MySQL }
const route = useRoute()
const router = useRouter()
const history = useHistoryStore()
const tab = computed(() => route.name)
const externalError = ref(false)
const storageError = ref(false)
function read(key: string) {
  try {
    return localStorage.getItem(key)
  }
  catch {
    storageError.value = true
    return null
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  }
  catch {
    storageError.value = true
  }
}
const profiles = ref(restoreProfiles(read('mobile.profiles')))
const sessions = reactive(new Map<string, Session>())
const order = reactive<WorkspaceOrder>({ workspaceIds: [], recentWorkspaces: [] })
const openSessions = computed(() => (order.workspaceIds ?? []).map(id => sessions.get(id)!))
const activeId = computed(() => order.recentWorkspaces[0] ?? '')
const workspaceItems = computed(() => openSessions.value.map(({ connection: c, tabs }) => ({
  id: c.id,
  connection: {
    name: c.name,
    type: c.engine.toUpperCase() as DatabaseType,
  },
  connected: true,
  statusLabel: [
    engines[c.engine],
    m.value[c.environment],
    c.host,
    m.value.readonly,
  ].join(' · '),
  detail: `${m.value[c.environment]} · ${m.value.readonly}`,
  danger: c.environment === 'prod',
  busy: tabs.some(t => t.operation.busy.value),
})))
const workspaceBar = ref<InstanceType<typeof WorkspaceStrip>>()
const pendingClose = ref<string>()
const closing = computed(() => sessions.get(pendingClose.value ?? ''))
const running = computed(() => closing.value?.tabs.some(t => t.operation.busy.value))
const active = computed(() => sessions.get(activeId.value))
const selected = ref<Profile>()
const editing = ref<Connection>()
const menu = ref<'actions' | 'new' | 'delete' | 'disconnect' | 'sessions'>()
const filter = ref('')
const viewMode = ref<'list' | 'grid'>('grid')
const form = ref<InstanceType<typeof ConnectionForm>>()
const editor = ref<InstanceType<typeof SqlWorkspace>>()
const canBack = computed(
  () => !!closing.value || !!editing.value || !!menu.value || tab.value !== 'connections' || !!filter.value,
)
function back() {
  if (closing.value) {
    pendingClose.value = undefined
  }
  else if (editing.value) {
    form.value?.back()
  }
  else if (menu.value) {
    menu.value = undefined
  }
  else if (tab.value !== 'connections') {
    if (tab.value !== 'queries' || !editor.value?.back())
      void router.push('/connections')
  }
  else {
    filter.value = ''
  }
}
const { frame, rail, split, short, compact, hidden } = useViewport(props.os, canBack, back)
watch(hidden, (value) => {
  if (value)
    sessions.forEach(stopSession)
})
onBeforeUnmount(() => sessions.forEach(stopSession))
const appStore = useAppStore()
const savedEditor = read('mobile.editor')
if (savedEditor) {
  try {
    appStore.setEditorConfig(readEditorPreferences(JSON.parse(savedEditor)))
  }
  catch { storageError.value = true }
}
watch(() => appStore.editorConfig, v => write('mobile.editor', JSON.stringify(v)), { deep: true })
const theme = read('mobile.theme')
appStore.setThemeType(theme === 'dark'
  ? ThemeType.DARK
  : theme === 'light'
    ? ThemeType.LIGHT
    : ThemeType.AUTO)
watch(() => appStore.themeType, v => write('mobile.theme', v))
watch(() => lang.global.locale.value, () => {
  document.documentElement.lang = currentBcp47Locale()
}, { immediate: true })
onBeforeUnmount(() => appStore.cleanup())
watch(profiles, v => write('mobile.profiles', JSON.stringify(v.map(profileOf))), { deep: true })
const pageProps = computed(() => {
  switch (tab.value) {
    case 'connections': return {
      'profiles': profiles.value,
      sessions,
      'filter': filter.value,
      'viewMode': viewMode.value,
      'onUpdate:filter': (v: string) => { filter.value = v },
      'onUpdate:viewMode': (v: 'list' | 'grid') => { viewMode.value = v },
      'onActions': actions,
      'onEnter': (p: Profile) => {
        if (!menu.value)
          enter(p)
      },
      'onCreate': () => { menu.value = 'new' },
    }
    case 'history': return {
      profiles: profiles.value,
      sessions,
      onEnter: enter,
      onRestore: restore,
    }
    case 'settings': return {
      profiles: profiles.value,
      count: sessions.size,
      onExternalError: () => { externalError.value = true },
    }
    case 'queries': return {
      onSelect: () => { menu.value = 'sessions' },
    }
    default: return {}
  }
})
function duplicate(profile: Profile) {
  const { id } = newConnection(profile.engine)
  editing.value = {
    ...profile,
    id,
    name: `${profile.name}${lang.global.t('connectionsPage.copySuffix')}`,
    pinned: false,
    username: '',
    password: '',
  }
  menu.value = undefined
}
function create(engine: Engine) {
  menu.value = undefined
  editing.value = newConnection(engine)
}
function pin(profile: Profile) {
  profile.pinned = !profile.pinned
  menu.value = undefined
}
function enter(profile: Profile) {
  menu.value = undefined
  if (!sessions.has(profile.id)) {
    editing.value = { ...profile, username: '', password: '' }
    return
  }
  focusWorkspace(profile.id)
  profiles.value = [
    profile,
    ...profiles.value.filter(p => p.id !== profile.id),
  ]
}
function focusWorkspace(id: string) {
  const session = sessions.get(id)
  if (!session)
    return
  if (!session.tabs.length && !order.workspaceIds?.includes(id))
    addTab(session)
  openWorkspace(order, id)
  void router.push('/queries')
}
function requestClose(id: string) {
  pendingClose.value = id
  if (closing.value && !running.value && !drafts(closing.value).length)
    finishClose(false)
}
function finishClose(save: boolean) {
  const session = closing.value
  if (!session || running.value)
    return
  pendingClose.value = undefined
  closeWorkspace(order, session.connection.id)
  clearWorkspace(session, save)
  if (!active.value)
    void router.push('/connections')
  else
    void nextTick(() => workspaceBar.value?.focusActive())
}
function connected(connection: Connection) {
  editing.value = undefined
  sessions.set(connection.id, newSession(connection))
  enter(profileOf(connection))
}
function restore({ connectionId, database, sql }: Pick<HistoryEntry, 'connectionId' | 'database' | 'sql'>) {
  const session = sessions.get(connectionId)
  if (!session || !database)
    return
  openQuery(session, sql, database)
  focusWorkspace(session.connection.id)
}
function closeSession(p: Profile) {
  const session = sessions.get(p.id)
  if (session)
    stopSession(session)
  closeWorkspace(order, p.id)
  sessions.delete(p.id)
  history.entries = history.entries.filter(e => e.connectionId !== p.id)
  if (menu.value === 'delete')
    profiles.value = profiles.value.filter(x => x.id !== p.id)
  menu.value = undefined
}
function actions(p: Profile) {
  selected.value = p
  menu.value = 'actions'
}
</script>

<template>
  <div
    class="mobile-shell"
    :class="{ rail, short, compact, hiddenContent: hidden }"
    :style="frame"
  >
    <FeatureRail touch :compact="!rail" @external-error="externalError = true">
      <button class="ui-pressable flex items-center justify-center" type="button" :aria-label="$t('plan.tab')" @click="router.push({ name: 'settings', query: { tab: 'account' } })">
        <SignedOutAvatar />
      </button>
    </FeatureRail>
    <main class="column fill">
      <small v-if="storageError" role="alert">{{ m.storage }}</small>
      <button v-if="externalError" role="alert" @click="externalError = false">
        {{ m.failed }} · https://github.com/geek-fun/sqlkit
      </button>
      <template v-if="tab === 'queries' && active">
        <header class="connection-tabs">
          <Button variant="ghost" :aria-label="m.back" @click="back">
            <ChevronLeft />
          </Button>
          <WorkspaceStrip ref="workspaceBar" :connections="workspaceItems" :active-id="activeId" touch @select="focusWorkspace" @close="requestClose" />
          <Button variant="ghost" :aria-label="$t('pages.queries.selectConnection')" @click="menu = 'sessions'">
            <Plus />
          </Button>
        </header>
        <div id="query-workspace" class="fill column" role="tabpanel" :aria-labelledby="`connection-workspace-${activeId}`">
          <SqlWorkspace
            :key="activeId" ref="editor"
            :session="active" :hidden="hidden" :split="split" :compact="compact"
          />
        </div>
      </template>
      <template v-else>
        <header class="topline main-heading">
          <Button v-if="tab !== 'connections'" variant="ghost" :aria-label="m.back" @click="back">
            <ChevronLeft />
          </Button>
          <h1 v-if="route.meta.titleKey">
            {{ $t(String(route.meta.titleKey)) }}
          </h1>
          <Button v-if="tab === 'connections'" variant="ghost" :aria-label="$t('common.buttons.createConnection')" @click="menu = 'new'">
            <Plus />
          </Button>
        </header>
        <RouterView v-slot="{ Component }">
          <component :is="Component" v-bind="pageProps" />
        </RouterView>
      </template>
    </main>
    <Sheet v-if="closing" :title="running ? closing.connection.name : $t('pages.queries.workspace.unsavedTitle')" @dismiss="back">
      <div class="scroll pad stack">
        <p v-if="running" role="status">
          {{ $t('pages.queries.workspace.running') }}
        </p>
        <template v-else>
          <p>{{ $t('pages.queries.workspace.unsavedMessage', { name: closing.connection.name }) }}</p>
          <small>{{ m.local }}</small>
          <Button @click="finishClose(true)">
            {{ m.saveFavorites }}
          </Button>
          <Button variant="destructive" @click="finishClose(false)">
            {{ $t('pages.queries.workspace.discard') }}
          </Button>
        </template>
        <Button variant="outline" @click="back">
          {{ $t('common.buttons.cancel') }}
        </Button>
      </div>
    </Sheet>
    <Sheet v-else-if="menu === 'new'" :title="$t('common.buttons.createConnection')" @dismiss="back">
      <div class="scroll pad">
        <button
          v-for="(name, engine) in engines"
          :key="engine"
          class="line option ui-pressable"
          @click="create(engine)"
        >
          <img class="vendor" :src="icons[engine]" alt=""><strong class="grow">{{ name }}</strong><ChevronRight />
        </button>
      </div>
    </Sheet>
    <Sheet v-else-if="menu === 'sessions'" :title="m.choose" @dismiss="back">
      <div class="scroll pad">
        <button v-for="p in profiles" :key="p.id" class="option ui-pressable" @click="enter(p)">
          {{ p.name }} · {{ sessions.get(p.id)?.tree.database ?? p.database
          }}<small>{{ m[p.environment] }} · {{ p.host }}</small>
        </button>
        <Button variant="outline" @click="menu = 'new'">
          <Plus />{{ $t('common.buttons.createConnection') }}
        </Button>
      </div>
    </Sheet>
    <Sheet v-else-if="selected && menu === 'actions'" :title="selected.name" @dismiss="back">
      <div class="scroll pad">
        <button
          class="option ui-pressable"
          @click="pin(selected)"
        >
          {{ selected.pinned ? m.unpin : m.pin }}
        </button>
        <button
          v-if="sessions.has(selected.id)"
          class="option ui-pressable"
          @click="menu = 'disconnect'"
        >
          {{ m.disconnect }}
        </button>
        <button v-else class="option ui-pressable" @click="enter(selected)">
          {{ $t('common.buttons.edit') }}
        </button>
        <button class="option ui-pressable" @click="duplicate(selected)">
          {{ $t('common.buttons.duplicate') }}
        </button>
        <button class="option ui-pressable danger" @click="menu = 'delete'">
          {{ $t('common.buttons.delete') }}
        </button>
      </div>
    </Sheet>
    <Sheet
      v-else-if="selected && menu"
      :title="`${menu === 'delete' ? $t('common.buttons.delete') : m.disconnect} · ${selected.name}`"
      @dismiss="back"
    >
      <div class="scroll pad stack">
        <p v-if="sessions.has(selected.id)">
          {{ m.local }}
        </p>
        <div class="line">
          <Button class="grow" variant="outline" @click="back">
            {{ $t('common.buttons.cancel') }}
          </Button>
          <Button class="grow" variant="destructive" @click="closeSession(selected)">
            {{ $t('common.buttons.confirm') }}
          </Button>
        </div>
      </div>
    </Sheet>
    <ConnectionForm
      v-if="editing"
      ref="form"
      :initial="editing"
      :hidden="hidden"
      @dismiss="editing = undefined"
      @connect="connected"
    />
  </div>
</template>
