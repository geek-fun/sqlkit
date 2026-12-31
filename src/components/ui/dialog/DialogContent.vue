<script setup lang="ts">
import type { DialogContentEmits, DialogContentProps } from 'radix-vue'
import type { HTMLAttributes } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  useForwardPropsEmits,
} from 'radix-vue'
import { computed, nextTick, provide, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { cn } from '@/lib/utils'
import { isMobile } from '@/mobile/platform'
import { taskActionTarget, taskTitleTarget } from './mobileTask'

type Props = {
  class?: HTMLAttributes['class']
  showClose?: boolean
  mobile?: 'page' | 'sheet'
  busy?: boolean
  dirty?: boolean
  mobileBack?: () => boolean
} & DialogContentProps

const props = withDefaults(defineProps<Props>(), {
  class: undefined,
  showClose: true,
})

const emits = defineEmits<DialogContentEmits>()

const { t } = useI18n()
const compact = useMediaQuery('(max-width: 767px), (max-height: 520px)')
const surface = computed(() => isMobile && compact.value
  ? props.mobile
  : undefined)
const page = computed(() => surface.value === 'page')
const titleTarget = shallowRef<HTMLElement | null>(null)
provide(taskTitleTarget, titleTarget)
const actionTarget = shallowRef<HTMLElement | null>(null)
provide(taskActionTarget, actionTarget)
const confirmDiscard = ref(false)
const closeControl = ref<HTMLButtonElement>()
const protectedTask = computed(() => isMobile && !!props.mobile)
const blocked = computed(() => protectedTask.value && (props.busy || !props.showClose))
const leave = () => {
  if (blocked.value)
    return
  if (protectedTask.value && props.mobileBack?.())
    return
  closeControl.value?.click()
}
const requestBack = () => {
  if (blocked.value)
    return
  if (protectedTask.value && props.dirty)
    confirmDiscard.value = true
  else leave()
}
const discard = async () => {
  confirmDiscard.value = false
  await nextTick()
  leave()
}
const onEscape = (event: KeyboardEvent) => {
  if (!protectedTask.value || event.defaultPrevented)
    return
  event.preventDefault()
  if (!event.isComposing)
    requestBack()
}
const onOutside = (event: Event) => {
  if (page.value || blocked.value || (protectedTask.value && props.dirty))
    event.preventDefault()
}
const onCancel = (event: MouseEvent) => {
  if (!protectedTask.value || !(event.target instanceof Element))
    return
  const button = event.target.closest('[data-task-cancel]')
  if (!button || button.closest('[role="dialog"]') !== event.currentTarget)
    return
  event.preventDefault()
  event.stopPropagation()
  requestBack()
}

const delegatedProps = computed(() => {
  const { class: _, showClose: __, mobile: _mobile, busy: _busy, dirty: _dirty, mobileBack: _back, ...delegated } = props
  return delegated
})

const forwarded = useForwardPropsEmits(delegatedProps, emits)

const focusDialog = (event: Event) => {
  if (isMobile && !event.defaultPrevented && event.target instanceof HTMLElement) {
    event.preventDefault()
    event.target.focus({ preventScroll: true })
  }
}
</script>

<template>
  <DialogPortal>
    <DialogOverlay
      v-if="!page"
      class="bg-background/80 inset-0 fixed z-50 data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0 motion-safe:data-[state=closed]:animate-out motion-safe:data-[state=open]:animate-in"
    />
    <DialogContent
      v-bind="forwarded"
      :data-mobile-task="isMobile ? props.mobile : undefined"
      :data-mobile-surface="surface"
      :class="
        cn(
          surface ? 'fixed z-50 flex flex-col gap-3 bg-background' : 'fixed left-1/2 top-1/2 z-50 grid w-full max-w-lg -translate-x-1/2 -translate-y-1/2 gap-3 border border-border bg-background p-4 shadow-lg duration-200 motion-safe:data-[state=open]:animate-in motion-safe:data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%] rounded-lg',
          props.class,
        )
      "
      @open-auto-focus="focusDialog"
      @escape-key-down="onEscape"
      @interact-outside="onOutside"
      @click.capture="onCancel"
      @vue:unmounted="confirmDiscard = false"
    >
      <header v-if="page" class="mobile-task-bar">
        <button type="button" class="mobile-task-back" :aria-label="t('common.task.back')" :disabled="blocked" @click="requestBack">
          <span class="i-carbon-chevron-left h-5 w-5" aria-hidden="true" />
        </button>
        <div ref="titleTarget" class="mobile-task-title" />
        <div ref="actionTarget" class="mobile-task-action" />
      </header>
      <slot />
      <DialogClose as-child>
        <button ref="closeControl" type="button" hidden tabindex="-1" />
      </DialogClose>
      <AlertDialog v-if="confirmDiscard" :open="confirmDiscard" @update:open="confirmDiscard = $event">
        <AlertDialogContent>
          <AlertDialogTitle>{{ t('common.task.discardTitle') }}</AlertDialogTitle>
          <AlertDialogDescription>{{ t('common.task.discardDescription') }}</AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>{{ t('common.task.keepEditing') }}</AlertDialogCancel>
            <AlertDialogAction :disabled="blocked" @click="discard">
              {{ t('common.task.discard') }}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <!-- Visually hidden description for accessibility (radix-vue requirement) -->
      <DialogDescription class="sr-only">
        Dialog content
      </DialogDescription>

      <button v-if="showClose && !page" type="button" class="dialog-close-button" :disabled="blocked" @click="requestBack">
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="h-4 w-4"
        >
          <path d="M18 6 6 18" />
          <path d="m6 6 12 12" />
        </svg>
        <span class="sr-only">{{ t('common.task.close') }}</span>
      </button>
    </DialogContent>
  </DialogPortal>
</template>

<style scoped>
.dialog-close-button {
  position: absolute;
  right: 1rem;
  top: 1rem;
  border-radius: 0.125rem;
  opacity: 0.7;
  transition: opacity 0.2s;
  background: transparent;
  border: none;
  padding: 0;
  color: inherit;
  cursor: pointer;
}

.dialog-close-button:hover {
  opacity: 1;
  background: transparent;
}

.dialog-close-button:focus {
  outline: none;
}

.dialog-close-button:focus-visible {
  outline: 1px solid hsl(var(--ring));
  outline-offset: 0;
}

.dialog-close-button:disabled {
  pointer-events: none;
}
</style>
