<script setup lang="ts">
import type { Session } from './session'
import type { Connection, Engine, Profile } from './sql'
import {
  ChevronLeft,
  ChevronRight,
  Database,
  Ellipsis,
  History,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  SquareTerminal,
  Star,
} from 'lucide-vue-next'
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import MySQL from '@/assets/images/database-icons/mysql-logo.svg'
import PostgreSQL from '@/assets/images/database-icons/postgresql-logo.svg'
import { Button } from '@/components/ui/button'
import { currentBcp47Locale, lang } from '@/lang'
import ConnectionForm from './ConnectionForm.vue'
import { locales, labels as m } from './messages'
import { workspace } from './session'
import Sheet from './Sheet.vue'
import { engines, newConnection, profileOf, restoreProfiles } from './sql'
import SqlWorkspace from './SqlWorkspace.vue'
import { useViewport } from './useViewport'

const props = defineProps<{ os: string }>()
const icons = { postgresql: PostgreSQL, mysql: MySQL }
const tabs = {
  connections: Database,
  query: SquareTerminal,
  history: History,
  settings: Settings,
}
const tab = ref<keyof typeof tabs>('connections')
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
const activeId = ref('')
const active = computed(() => sessions.get(activeId.value))
const selected = ref<Profile>()
const editing = ref<Connection>()
const menu = ref<'actions' | 'new' | 'delete' | 'disconnect' | 'sessions'>()
const filter = ref('')
const collapsed = ref(false)
const form = ref<InstanceType<typeof ConnectionForm>>()
const editor = ref<InstanceType<typeof SqlWorkspace>>()
const canBack = computed(
  () => !!editing.value || !!menu.value || tab.value !== 'connections' || !!filter.value,
)
function back() {
  if (editing.value) {
    form.value?.back()
  }
  else if (menu.value) {
    menu.value = undefined
  }
  else if (tab.value !== 'connections') {
    if (tab.value !== 'query' || !editor.value?.back())
      tab.value = 'connections'
  }
  else {
    filter.value = ''
  }
}
const { frame, rail, split, short, compact, hidden } = useViewport(props.os, canBack, back)
const localeNames = [
  'English',
  '简体中文',
  '繁體中文',
  'Português',
  '日本語',
  '한국어',
  'Español',
]
const theme = ref(read('mobile.theme') || 'system')
const system = window.matchMedia('(prefers-color-scheme: dark)')
function updateTheme() {
  document.documentElement.classList.toggle(
    'dark',
    theme.value === 'dark' || (theme.value === 'system' && system.matches),
  )
}
system.addEventListener('change', updateTheme)
watch(theme, () => {
  updateTheme()
  write('mobile.theme', theme.value)
})
updateTheme()
watch(
  () => lang.global.locale.value,
  (v) => {
    document.documentElement.lang = currentBcp47Locale()
    write('lang', v)
  },
)
document.documentElement.lang = currentBcp47Locale()
watch(profiles, v => write('mobile.profiles', JSON.stringify(v.map(profileOf))), { deep: true })
const list = ref<'history' | 'saved'>('history')
const visible = computed(() =>
  profiles.value.filter(p =>
    tab.value === 'history'
      ? list.value === 'saved' && p.pinned
      : [
          p.name,
          p.host,
          p.database,
          engines[p.engine],
        ].some(x =>
          x.toLowerCase().includes(filter.value.trim().toLowerCase()),
        ),
  ),
)
const entries = computed(() =>
  Array.from(sessions.values()).flatMap(s =>
    Array.from(s.workspaces, ([database, w]) =>
      (list.value === 'history'
        ? w.history
        : w.favorites).map(sql => ({ session: s, database, sql }))).flat(),
  ),
)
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
  activeId.value = profile.id
  profiles.value = [
    profile,
    ...profiles.value.filter(p => p.id !== profile.id),
  ]
  tab.value = 'query'
}
function connected(connection: Connection) {
  editing.value = undefined
  sessions.set(connection.id, {
    connection,
    workspaces: new Map(),
  })
  enter(profileOf(connection))
}
function restore({ session, database, sql }: (typeof entries.value)[number]) {
  session.connection.database = database
  const w = workspace(session)
  w.sql = sql
  w.selected = undefined
  w.catalog = false
  w.stage = 'editor'
  activeId.value = session.connection.id
  tab.value = 'query'
}
function closeSession(p: Profile) {
  sessions.delete(p.id)
  if (p.id === activeId.value)
    activeId.value = sessions.keys().next().value ?? ''
  if (menu.value === 'delete')
    profiles.value = profiles.value.filter(x => x.id !== p.id)
  menu.value = undefined
}
function actions(p: Profile) {
  selected.value = p
  menu.value = 'actions'
}
function navigate(key: keyof typeof tabs) {
  if (key === 'query' && !active.value) {
    tab.value = 'connections'
    menu.value = 'sessions'
  }
  else {
    tab.value = key
  }
}
let timer: ReturnType<typeof setTimeout> | undefined
function release() {
  clearTimeout(timer)
}
function hold(e: PointerEvent, p: Profile) {
  release()
  if (e.pointerType === 'touch')
    timer = setTimeout(actions, 550, p)
}
onBeforeUnmount(() => {
  release()
  system.removeEventListener('change', updateTheme)
})
</script>

<template>
  <div
    class="mobile-shell"
    :class="{ rail, short, compact, collapsed: rail && collapsed, hiddenContent: hidden }"
    :style="frame"
  >
    <nav aria-label="SqlKit">
      <Button
        v-if="rail"
        variant="ghost"
        :aria-label="collapsed ? m.expand : m.collapse"
        @click="collapsed = !collapsed"
      >
        <PanelLeftOpen v-if="collapsed" /><PanelLeftClose v-else />
      </Button>
      <button
        v-for="(icon, key) in tabs"
        :key="key"
        class="ui-pressable"
        :aria-label="m[key]"
        :aria-current="tab === key ? 'page' : undefined"
        @click="navigate(key)"
      >
        <component :is="icon" /><span>{{ m[key] }}</span>
      </button>
    </nav>
    <main class="column fill">
      <small v-if="storageError" role="alert">{{ m.storage }}</small>
      <SqlWorkspace
        v-if="tab === 'query' && active"
        :key="activeId"
        ref="editor"
        :session="active"
        :hidden="hidden"
        :split="split"
        @sessions="menu = 'sessions'"
        @back="back"
      />
      <template v-else>
        <header class="topline main-heading">
          <Button v-if="tab !== 'connections'" variant="ghost" :aria-label="m.back" @click="back">
            <ChevronLeft />
          </Button>
          <h1>{{ m[tab] }}</h1>
          <Button
            v-if="tab === 'connections'"
            variant="ghost"
            :aria-label="$t('common.buttons.createConnection')"
            @click="menu = 'new'"
          >
            <Plus />
          </Button>
        </header>
        <div v-if="tab === 'settings'" class="scroll measure pad stack">
          <label>{{ m.language
          }}<select v-model="lang.global.locale.value">
            <option v-for="(l, i) in locales" :key="l" :value="l">{{ localeNames[i] }}</option>
          </select></label>
          <label>{{ m.theme
          }}<select v-model="theme">
            <option v-for="t in ['system', 'light', 'dark'] as const" :key="t" :value="t">
              {{ m[t] }}
            </option>
          </select></label>
          <section>
            <h2>{{ m.connections }} · {{ profiles.length }}</h2>
            <small v-for="(name, engine) in engines" :key="engine">{{ name }} · {{ profiles.filter(p => p.engine === engine).length }}</small>
            <small>{{ m.sessions }} · {{ sessions.size }}</small>
          </section>
          <p class="hint">
            {{ m.session }} {{ m.local }}
          </p>
        </div>
        <div v-else-if="!profiles.length && tab === 'connections'" class="scroll">
          <div class="welcome">
            <Database class="mark" />
            <h2>{{ m.intro }}</h2>
            <p class="hint">
              {{ m.start }}
            </p>
            <Button @click="menu = 'new'">
              <Plus />{{ $t('common.buttons.createConnection') }}
            </Button>
          </div>
        </div>
        <div v-else class="scroll measure pad stack">
          <template v-if="tab === 'connections'">
            <input v-model="filter" type="search" :aria-label="m.find" :placeholder="m.find">
            <h2>{{ m.recent }}</h2>
          </template>
          <div v-else class="line">
            <Button v-for="section in ['history', 'saved'] as const" :key="section" class="grow" variant="outline" :aria-pressed="list === section" @click="list = section">
              {{ m[section] }}
            </Button>
          </div>
          <p v-if="!visible.length && (tab === 'connections' || !entries.length)" class="hint">
            {{ tab === 'history' && list === 'saved' ? m.emptySaved : m.empty }}
          </p>
          <div v-for="p in visible" :key="p.id" class="line profile">
            <button
              class="line ui-pressable grow"
              @pointerdown="hold($event, p)"
              @pointermove="release"
              @pointerup="release"
              @pointercancel="release"
              @contextmenu.prevent="actions(p)"
              @click="!menu && enter(p)"
            >
              <img class="vendor" :src="icons[p.engine]" :alt="engines[p.engine]">
              <span class="grow"><strong>{{ p.name }}</strong>
                <small>{{ m[p.environment] }} · {{ p.host }} ·
                  {{ sessions.get(p.id)?.connection.database ?? p.database }}</small>
                <small v-if="sessions.has(p.id)" class="positive">{{ m.openSession }}</small> </span><Star v-if="p.pinned" class="pinned" /><ChevronRight />
            </button>
            <Button variant="ghost" :aria-label="`${m.more} · ${p.name}`" @click="actions(p)">
              <Ellipsis />
            </Button>
          </div>
          <template v-if="tab === 'history'">
            <small>{{ m.local }}</small>
            <button
              v-for="(fav, i) in entries"
              :key="i"
              class="option ui-pressable"
              @click="restore(fav)"
            >
              <small>{{ m[fav.session.connection.environment] }} · {{ fav.session.connection.name }} · {{ fav.database }}</small>{{ fav.sql }}
            </button>
          </template>
        </div>
      </template>
    </main>
    <Sheet v-if="menu === 'new'" :title="$t('common.buttons.createConnection')" @dismiss="back">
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
          {{ p.name }} · {{ sessions.get(p.id)?.connection.database ?? p.database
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
