<script setup lang="ts">
import type { Session } from './session'
import type { Profile } from './sql'
import type { HistoryEntry } from '@/store/historyStore'
import { computed, ref } from 'vue'
import HistoryView from '@/components/HistoryView.vue'
import { Button } from '@/components/ui/button'
import { useHistoryStore } from '@/store/historyStore'
import { labels as m } from './messages'

const props = defineProps<{ profiles: Profile[], sessions: Map<string, Session> }>()
const emit = defineEmits<{ enter: [profile: Profile], restore: [entry: Pick<HistoryEntry, 'connectionId' | 'database' | 'sql'>] }>()
const list = ref<'history' | 'saved'>('history')
const history = useHistoryStore()
const pinned = computed(() => props.profiles.filter(p => p.pinned))
const favorites = computed(() => Array.from(props.sessions.values()).flatMap(s =>
  Array.from(s.databases, ([database, db]) => {
    const { id: connectionId, name, environment } = s.connection
    const starred = history.entries.filter(e => e.isFavorite && e.connectionId === connectionId && e.database === database)
    return Array.from(new Set([
      ...db.favorites,
      ...starred.map(e => e.sql),
    ]), sql => ({
      connectionId,
      database,
      sql,
      name,
      environment,
    }))
  }).flat(),
))
</script>

<template>
  <div class="column fill mobile-history">
    <div class="line px-4 pt-2">
      <Button v-for="section in ['history', 'saved'] as const" :key="section" class="grow" variant="outline" :aria-pressed="list === section" @click="list = section">
        {{ m[section] }}
      </Button>
    </div>
    <small class="px-5 pt-2">{{ m.local }}</small>
    <div v-if="list === 'history'" class="fill">
      <HistoryView @rerun="emit('restore', $event)" />
    </div>
    <div v-else class="scroll measure pad stack">
      <p v-if="!pinned.length && !favorites.length" class="hint">
        {{ m.emptySaved }}
      </p>
      <button v-for="p in pinned" :key="p.id" class="option ui-pressable" @click="emit('enter', p)">
        {{ p.name }} · {{ p.database }}
      </button>
      <button v-for="(fav, i) in favorites" :key="i" class="option ui-pressable" @click="emit('restore', fav)">
        <small>{{ m[fav.environment] }} · {{ fav.name }} · {{ fav.database }}</small>{{ fav.sql }}
      </button>
    </div>
  </div>
</template>
