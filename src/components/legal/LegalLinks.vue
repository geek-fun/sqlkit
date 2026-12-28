<script setup lang="ts">
import { invoke } from '@tauri-apps/api/core'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { currentBcp47Locale } from '@/lang'
import { isMobile } from '@/mobile/platform'

const props = defineProps<{ disabled?: boolean }>()
const documents = ['terms', 'privacy'] as const
type LegalDocument = typeof documents[number]
const { t } = useI18n()
const opening = ref<LegalDocument>()
const failed = ref<LegalDocument>()

const openDocument = async (document: LegalDocument) => {
  if (props.disabled || opening.value)
    return

  failed.value = undefined
  opening.value = document
  try {
    await invoke('open_legal_document', {
      document,
      locale: currentBcp47Locale(),
    })
  }
  catch {
    failed.value = document
  }
  finally {
    opening.value = undefined
  }
}
</script>

<template>
  <div>
    <div class="flex flex-wrap gap-x-2 justify-center">
      <Button
        v-for="doc in documents" :key="doc"
        type="button" variant="link" size="sm"
        class="text-body px-2 gap-1.5 h-auto whitespace-normal"
        :class="isMobile ? 'min-h-12' : 'min-h-7'"
        :disabled="disabled"
        :aria-disabled="disabled || Boolean(opening)"
        :aria-busy="opening === doc"
        @click="openDocument(doc)"
      >
        {{ t(`legal.${doc}`) }}
        <span
          aria-hidden="true" class="shrink-0 h-3.5 w-3.5"
          :class="opening === doc ? 'i-carbon-circle-dash animate-spin' : 'i-carbon-launch'"
        />
      </Button>
    </div>
    <p v-if="failed" class="text-xs text-destructive-text text-center" role="alert">
      {{ t('legal.openFailed', { document: t(`legal.${failed}`) }) }}
    </p>
  </div>
</template>
