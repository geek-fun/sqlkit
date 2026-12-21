<script setup lang="ts">
import type { Session } from './session'
import type { Profile } from './sql'
import type { DatabaseType } from '@/store/connectionStore'
import { Database, Ellipsis, Plus, Star } from 'lucide-vue-next'
import { computed, onBeforeUnmount } from 'vue'
import { filterConnections } from '@/common/connectionSearch'
import ConnectionIdentity from '@/components/connections/ConnectionIdentity.vue'
import SavedConnectionsToolbar from '@/components/connections/SavedConnectionsToolbar.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { labels as m } from './messages'
import { engines } from './sql'

const props = defineProps<{ profiles: Profile[], sessions: Map<string, Session> }>()
const emit = defineEmits<{ enter: [profile: Profile], actions: [profile: Profile], create: [] }>()
const filter = defineModel<string>('filter', { required: true })
const viewMode = defineModel<'grid' | 'list'>('viewMode', { required: true })
const visible = computed(() => filterConnections(props.profiles, filter.value, p => [engines[p.engine], p.database]))
let timer: number | undefined
function release() {
  clearTimeout(timer)
}
function hold(e: PointerEvent, p: Profile) {
  release()
  if (e.pointerType === 'touch')
    timer = window.setTimeout(emit, 550, 'actions', p)
}
onBeforeUnmount(release)
</script>

<template>
  <div class="scroll">
    <div v-if="!profiles.length" class="welcome">
      <Database class="mark" />
      <h2>{{ m.intro }}</h2>
      <p class="hint">
        {{ m.start }}
      </p>
      <Button @click="emit('create')">
        <Plus />{{ $t('common.buttons.createConnection') }}
      </Button>
    </div>
    <div v-else class="pt-5">
      <SavedConnectionsToolbar v-model:connection-search="filter" v-model:view-mode="viewMode" :empty="!visible.length" />
      <div class="connection-list mx-6 pb-6 gap-3 grid" :class="viewMode">
        <Card v-for="p in visible" :key="p.id" class="profile relative">
          <button
            class="ui-pressable p-4 text-left w-full block"
            @pointerdown="hold($event, p)" @pointermove="release" @pointerup="release"
            @pointercancel="release" @contextmenu.prevent="emit('actions', p)"
            @click="emit('enter', p)"
          >
            <span class="identity">
              <ConnectionIdentity :connection="{ name: p.name, type: p.engine.toUpperCase() as DatabaseType }" :connection-url="`${p.host}:${p.port} · ${sessions.get(p.id)?.tree.database ?? p.database}`" />
            </span>
            <span class="mt-3 flex flex-wrap gap-2 items-center">
              <Badge variant="outline">{{ engines[p.engine] }}</Badge>
              <Badge variant="secondary" :class="{ danger: p.environment === 'prod' }">{{ m[p.environment] }}</Badge>
              <Star v-if="p.pinned" class="pinned" />
              <small v-if="sessions.has(p.id)" class="positive">{{ m.openSession }}</small>
            </span>
          </button>
          <Button class="right-1 top-1 absolute" variant="ghost" size="icon" :aria-label="`${m.more} · ${p.name}`" @click="emit('actions', p)">
            <Ellipsis />
          </Button>
        </Card>
      </div>
    </div>
  </div>
</template>
