import { computed, shallowRef, watch } from 'vue'
import { isMobile } from '@/mobile/platform'

// Compare only the editable fields of the mounted form. Never persist a draft.
export const useTaskDraft = (open: () => boolean, fields: () => unknown) => {
  const initial = shallowRef<string>()
  watch(open, (visible) => {
    initial.value = isMobile && visible
      ? JSON.stringify(fields())
      : undefined
  }, { immediate: true, flush: 'post' })
  return computed(() => initial.value !== undefined && initial.value !== JSON.stringify(fields()))
}
