<script setup lang="ts">
import type { AgentSession } from '@/store/dataStudioStore'
import { nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'

const props = defineProps<{
  session: AgentSession
  title: string
  time: string
  timeTooltip: string
  active: boolean
  renaming: boolean
}>()

const emit = defineEmits<{
  select: []
  rename: []
  submit: [title: string]
  cancel: []
  pin: []
  archive: []
  unarchive: []
  delete: []
}>()

const { t } = useI18n()
const draft = ref('')
const editingElement = ref<{ $el: HTMLInputElement }>()
const actions = ref<{ $el: HTMLButtonElement }>()
let finished = false

watch(() => props.renaming, async (renaming) => {
  if (!renaming)
    return
  draft.value = props.title
  finished = false
  await nextTick()
  editingElement.value?.$el.focus()
  editingElement.value?.$el.select()
})

const completeRename = (cancel: boolean, restoreFocus: boolean) => {
  if (finished)
    return
  finished = true
  if (cancel)
    emit('cancel')
  else
    emit('submit', draft.value)
  if (restoreFocus)
    void nextTick(() => actions.value?.$el.focus())
}

const onEnter = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229)
    return
  event.preventDefault()
  completeRename(false, true)
}
</script>

<template>
  <li
    class="session-list-row group rounded-lg flex min-h-8 min-w-0 transition-colors duration-150 items-center relative z-10 motion-reduce:transition-none"
    :class="{ 'session-list-row--active': active }"
    :data-session-active="active ? 'true' : undefined"
  >
    <Input
      v-if="renaming"
      ref="editingElement"
      v-model="draft"
      class="text-body mx-1 h-7 min-w-0"
      :aria-label="t('dataStudio.history.rename')"
      @keydown.enter="onEnter"
      @keydown.esc.prevent="completeRename(true, true)"
      @blur="completeRename(false, false)"
    />
    <template v-else>
      <button
        type="button"
        class="ui-pressable ps-2 text-left rounded-lg flex flex-1 gap-1.5 h-8 min-w-0 cursor-pointer items-center focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset--2"
        :aria-current="active ? 'true' : undefined"
        :title="title"
        @click="emit('select')"
      >
        <span v-if="session.pinned_at != null" aria-hidden="true" class="i-lucide-pin text-muted-foreground shrink-0 h-3 w-3" />
        <span
          class="text-body flex-1 min-w-0 truncate transition-colors duration-150 motion-reduce:transition-none"
          :class="active
            ? 'text-foreground font-medium'
            : 'text-foreground/72 group-hover:text-foreground'"
        >{{ title }}</span>
        <time
          class="text-caption shrink-0 tabular-nums"
          :class="active ? 'text-foreground/65' : 'text-muted-foreground'"
          :title="timeTooltip"
        >{{ time }}</time>
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <Button
            ref="actions"
            variant="ghost"
            size="icon"
            class="opacity-0 shrink-0 h-7 w-7 transition-opacity duration-150 data-[state=open]:opacity-100 focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 motion-reduce:transition-none"
            :aria-label="t('dataStudio.history.moreActions', { title })"
          >
            <span aria-hidden="true" class="i-lucide-ellipsis h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem v-if="session.archived_at == null" @select="emit('pin')">
            <span aria-hidden="true" :class="session.pinned_at == null ? 'i-lucide-pin' : 'i-lucide-pin-off'" />
            {{ t(session.pinned_at == null ? 'dataStudio.history.pin' : 'dataStudio.history.unpin') }}
          </DropdownMenuItem>
          <DropdownMenuItem @select="emit('rename')">
            <span aria-hidden="true" class="i-lucide-pencil" />
            {{ t('dataStudio.history.rename') }}
          </DropdownMenuItem>
          <DropdownMenuItem v-if="session.archived_at == null" @select="emit('archive')">
            <span aria-hidden="true" class="i-lucide-archive" />
            {{ t('dataStudio.history.archive') }}
          </DropdownMenuItem>
          <DropdownMenuItem v-else @select="emit('unarchive')">
            <span aria-hidden="true" class="i-lucide-archive-restore" />
            {{ t('dataStudio.history.unarchive') }}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem class="text-destructive-text focus:text-destructive-text" @select="emit('delete')">
            <span aria-hidden="true" class="i-lucide-trash-2" />
            {{ t('dataStudio.history.delete') }}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </template>
  </li>
</template>

<style scoped>
.session-list-row:hover {
  background-color: var(--list-hover-bg);
}

.session-list-row--active {
  background-color: var(--list-active-bg);
}

.session-list-row--active:hover {
  background-color: var(--list-active-hover-bg);
}
</style>
