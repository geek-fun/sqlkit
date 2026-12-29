<script setup lang="ts">
import type { Entry, Workspace } from './engine'
import type { Catalog } from './enrollment'
import { invoke } from '@tauri-apps/api/core'
import { open, save } from '@tauri-apps/plugin-dialog'
import { readTextFile, stat, writeTextFile } from '@tauri-apps/plugin-fs'
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { isOhos } from '@/mobile/platform'
import { useAccountStore } from '@/store/accountStore'
import { restorable, unpack } from './archive'
import { recoveryCode } from './crypto'
import { useSyncSession } from './session'

const sync = useSyncSession()
const user = useAccountStore()
const { t } = useI18n()
const l = (key: string) => t(`workspaceSync.${key}`)
const devices = shallowRef<Catalog>()
const request = ref('')
const approvals = ref<Record<string, string>>({})
const secret = ref('')
const next = ref('')
const source = ref('')
const fileCode = ref('')
const candidates = shallowRef<Entry[]>([])
const selected = ref<string[]>([])
const older = shallowRef<Entry[]>([])
const mode = ref<'devices' | 'backups' | 'keys'>()
const confirmation = ref<{ label: string, work: () => void }>()
const ask = (label: string, work: () => void) => {
  confirmation.value = { label, work }
}
const confirm = () => {
  const run = confirmation.value?.work
  confirmation.value = undefined
  run?.()
}
const clear = () => {
  devices.value = undefined
  request.value = ''
  approvals.value = {}
  secret.value = ''
  next.value = ''
  source.value = ''
  fileCode.value = ''
  candidates.value = []
  older.value = []
  selected.value = []
  confirmation.value = undefined
}
watch(
  () => sync.generation,
  () => {
    clear()
    mode.value = undefined
  },
  { flush: 'sync' },
)
watch(() => !!sync.view, clear, { flush: 'sync' })
const refresh = async (client: Workspace) => {
  const version = sync.generation
  const value = await client.catalog()
  if (version === sync.generation)
    devices.value = value
}
const toggle = (value: typeof mode.value) => {
  clear()
  mode.value = value === mode.value
    ? undefined
    : value
  if (mode.value === 'devices' || mode.value === 'backups')
    void sync.run(refresh)
}
const requestAccess = () =>
  sync.run(async (client) => {
    const version = sync.generation
    const code = recoveryCode()
    await client.pairing(code, 'request')
    if (version === sync.generation)
      request.value = code
  })
const action = (work: (client: Workspace) => Promise<unknown>) =>
  sync.run(async (client) => {
    await work(client)
    approvals.value = {}
    secret.value = ''
    await refresh(client)
  })
const preview = (items: Entry[], owner: string, previous: Entry[] = []) => {
  candidates.value = restorable(items)
  source.value = owner
  selected.value = []
  older.value = previous
}
const previewSnapshot = (id: string) => {
  const version = sync.generation
  void sync.run(async (client) => {
    const rows = await client.restore(id)
    if (version === sync.generation)
      preview(rows, user.userId)
  })
}
const swapVersion = (row: Entry) => {
  const replaced = candidates.value.filter(r => r.id === row.id)
  preview([
    row,
    ...candidates.value.filter(r => r.id !== row.id),
  ], source.value, [
    ...replaced,
    ...older.value.filter(r => r.operation !== row.operation),
  ])
}
const fileError = (): never => {
  throw new Error('storage')
}
const readArchive = async (file: string) => {
  if ((await stat(file).catch(fileError)).size > 128 * 1024 * 1024)
    throw new Error('large')
  return readTextFile(file).catch(fileError)
}
const review = async () => {
  const version = sync.generation
  await sync.run(async () => {
    const file = isOhos
      ? null
      : await open({ multiple: false, directory: false }).catch(fileError)
    if (version !== sync.generation)
      return
    const data = isOhos
      ? await invoke<string | null>('workspace_file', { data: null })
      : file
        ? await readArchive(file)
        : null
    if (!data)
      return
    if (version !== sync.generation)
      return
    const result = await unpack(data, fileCode.value.trim())
    if (version === sync.generation) {
      preview(result.items, result.owner, result.older)
      fileCode.value = ''
    }
  })
}
const exportData = (cloud: boolean) =>
  sync.run(async (client) => {
    const version = sync.generation
    const text = await client.exportFile(cloud)
    if (version !== sync.generation)
      return
    if (isOhos) {
      await invoke('workspace_file', { data: text })
      return
    }
    const path = await save({
      defaultPath:
        `SqlKit-${
          new Date().toISOString().slice(0, 10)
        }-${
          crypto.randomUUID().slice(0, 8)
        }.sqlkit-backup`,
    }).catch(fileError)
    if (path && version === sync.generation)
      await writeTextFile(path, text).catch(fileError)
  })
const chosen = computed(() => candidates.value.filter(row => selected.value.includes(row.id)))
const missing = computed(() =>
  chosen.value.some(
    row =>
      row.item
      && row.item.kind !== 'connection'
      && row.item.connectionId
      && !selected.value.includes(row.item.connectionId),
  ),
)
const restore = () => {
  const entries = chosen.value
  void sync.change(async (client) => {
    await client.importCopies(entries)
    preview([], '')
  })
}
const rejoin = async () => {
  const code = secret.value.trim()
  if (!code)
    return
  await sync.replaceKey(code, true)
  if (!sync.needsRejoin)
    secret.value = ''
}
const rotate = () =>
  void sync.replaceKey(next.value).then(() => {
    if (!sync.error)
      clear()
  })
</script>

<template>
  <div class="gap-2 grid min-w-0">
    <template v-if="!sync.view">
      <Button v-if="sync.remembered" variant="outline" @click="sync.unlock('', false, 'device')">
        {{ l('deviceUnlock') }}
      </Button>
      <Button v-if="sync.status?.space && !request" variant="outline" @click="requestAccess">
        {{ l('request') }}
      </Button>
      <template v-if="request">
        <p class="text-xs">
          {{ l('pairNote') }}
        </p>
        <code class="select-text break-all">{{ request }}</code>
        <Button @click="sync.unlock(request, false, 'claim')">
          {{ l('claim') }}
        </Button>
        <Button variant="outline" @click="request = ''">
          {{ t('common.buttons.cancel') }}
        </Button>
      </template>
    </template>
    <template v-else>
      <div class="flex flex-wrap gap-2">
        <Button
          v-for="section in ['devices', 'keys', 'backups'] as const"
          :key="section"
          size="sm"
          variant="outline"
          :aria-expanded="mode === section"
          @click="toggle(section)"
        >
          {{ l(section) }}
        </Button>
      </div>
      <div v-if="mode" class="p-3 border rounded-md gap-2 grid min-w-0">
        <Button v-if="mode !== 'keys'" size="sm" variant="outline" @click="sync.run(refresh)">
          {{ l('refresh') }}
        </Button>
        <template v-if="mode === 'devices'">
          <p class="text-xs">
            {{ l('deviceNote') }}
          </p>
          <div v-for="d in devices?.devices" :key="d.id" class="pt-2 border-t gap-1 grid">
            <strong class="break-all">
              {{ d.label }} · {{ d.id.slice(0, 8) }}
              {{ d.id === devices?.member ? `(${t('accountSecurity.here')})` : '' }}
            </strong>
            <small>{{ new Date(d.seen).toLocaleString() }}</small>
            <template v-if="d.id !== devices?.member">
              <template v-if="d.challenge">
                <Input
                  v-model="approvals[d.id]"
                  type="password"
                  autocomplete="off"
                  :aria-label="l('pairNote')"
                  :placeholder="l('pairNote')"
                />
                <Button :disabled="!approvals[d.id]?.trim()" @click="action(c => c.approve(d, approvals[d.id].trim()))">
                  {{ l('approve') }}
                </Button>
              </template>
              <Button
                variant="outline"
                @click="ask(`${l('revoke')} · ${d.label}`, () => action(c => c.revoke(d.id)))"
              >
                {{ l('revoke') }}
              </Button>
            </template>
          </div>
        </template>
        <template v-if="mode === 'keys'">
          <p class="text-xs">
            {{ l('keyNote') }}
          </p>
          <Button variant="outline" @click="sync.remember(!sync.remembered)">
            {{ l(sync.remembered ? 'requireCode' : 'remember') }}
          </Button>
          <template v-if="sync.needsRejoin">
            <Input
              v-model="secret"
              type="password"
              autocomplete="off"
              :aria-label="l('key')"
              :placeholder="l('key')"
            />
            <Button :disabled="!secret.trim()" @click="rejoin">
              {{ l('rejoin') }}
            </Button>
          </template>
          <Button v-if="!next" variant="outline" @click="next = recoveryCode()">
            {{ l('rotate') }}
          </Button>
          <template v-else>
            <p class="text-xs">
              {{ l('warning') }}
            </p>
            <code class="select-text break-all">{{ next }}</code>
            <Button @click="ask(l('rotate'), rotate)">
              {{ l('enable') }}
            </Button>
            <Button variant="outline" @click="next = ''; confirmation = undefined">
              {{ t('common.buttons.cancel') }}
            </Button>
          </template>
        </template>
        <template v-if="mode === 'backups'">
          <p class="text-xs">
            {{ l('backupNote') }}
          </p>
          <Button @click="action(c => c.backup())">
            {{ l('snapshot') }}
          </Button>
          <div
            v-for="backup in devices?.backups"
            :key="backup.id"
            class="flex flex-wrap gap-2 items-center"
          >
            <Button variant="outline" @click="previewSnapshot(backup.id)">
              {{ new Date(backup.createdAt).toLocaleString() }} · {{ backup.cursor }}
            </Button>
            <Button
              variant="ghost"
              @click="
                ask(`${t('common.buttons.delete')} · ${backup.cursor}`, () =>
                  action(c => c.dropBackup(backup.id)),
                )
              "
            >
              {{ t('common.buttons.delete') }}
            </Button>
          </div>
          <Button variant="outline" @click="exportData(true)">
            {{ l('export') }}
          </Button>
          <Button variant="outline" @click="exportData(false)">
            {{ l('localExport') }}
          </Button>
          <Input
            v-model="fileCode"
            type="password"
            autocomplete="off"
            :aria-label="l('key')"
            :placeholder="l('key')"
          />
          <Button variant="outline" :disabled="!fileCode.trim()" @click="review">
            {{ l('file') }}
          </Button>
          <div v-if="source" class="gap-2 grid">
            <p class="text-sm break-all">
              {{ source }} → {{ user.email || user.userId }}
            </p>
            <p class="text-xs">
              {{ l('copyNote') }}
            </p>
            <label
              v-for="row in candidates"
              :key="row.id"
              class="flex gap-2 min-h-9 break-all items-center"
            >
              <input v-model="selected" type="checkbox" :value="row.id">
              {{ row.item?.name }} · {{ row.id.slice(0, 8) }}
            </label>
            <small v-if="missing" role="alert">{{ l('dependency') }}</small>
            <Button
              :disabled="!chosen.length || missing"
              @click="ask(`${l('copy')} · ${chosen.length}`, restore)"
            >
              {{ l('copy') }}
            </Button>
            <details v-if="older.length">
              <summary>{{ l('history') }} · {{ older.length }}</summary>
              <div
                v-for="row in older"
                :key="row.operation"
                class="flex flex-wrap gap-1 items-center"
              >
                {{ row.item?.name }} {{ row.time }}
                <Button
                  size="sm"
                  variant="outline"
                  @click="swapVersion(row)"
                >
                  {{ l('reviewVersion') }}
                </Button>
              </div>
            </details>
          </div>
        </template>
        <div v-if="confirmation" class="gap-2 grid" role="alert">
          <strong class="break-all">{{ confirmation.label }}</strong>
          <Button variant="destructive" @click="confirm">
            {{ t('common.buttons.confirm') }}
          </Button>
          <Button variant="outline" @click="confirmation = undefined">
            {{ t('common.buttons.cancel') }}
          </Button>
        </div>
      </div>
    </template>
  </div>
</template>
