<script setup lang="ts">
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'
import { editorRanges, validEditorNumber } from '@/common/editorPreferences'
import { Card, CardContent } from '@/components/ui/card'
import { InfoTip } from '@/components/ui/info-tip'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAppStore } from '@/store/appStore'

defineProps<{ touch?: boolean }>()
const { t } = useI18n()
const appStore = useAppStore()
type NumericSetting = keyof typeof editorRanges
const fields = Object.keys(editorRanges) as NumericSetting[]
const errors = reactive<Partial<Record<NumericSetting, string>>>({})
function change(key: NumericSetting, value: string | number) {
  const number = Number(value)
  if (!validEditorNumber(key, number)) {
    errors[key] = t(`pages.settings.editor.${key}Error`)
    return
  }
  errors[key] = ''
  appStore.setEditorConfig({ [key]: number })
}

const wordWrap = computed(() => appStore.editorConfig.wordWrap)
const showLineNumbers = computed(() => appStore.editorConfig.showLineNumbers)
const showMinimap = computed(() => appStore.editorConfig.showMinimap)

const toggleWordWrap = () => appStore.setEditorConfig({ wordWrap: !appStore.editorConfig.wordWrap })
const toggleLineNumbers = () => appStore.setEditorConfig({ showLineNumbers: !appStore.editorConfig.showLineNumbers })
const toggleMinimap = () => appStore.setEditorConfig({ showMinimap: !appStore.editorConfig.showMinimap })
</script>

<template>
  <Card>
    <CardContent class="pt-6 space-y-5">
      <div v-for="key in fields" :key="key" class="flex gap-4 items-center justify-between">
        <div class="flex gap-1 items-center">
          <Label>{{ t(`pages.settings.editor.${key}`) }}</Label>
          <InfoTip v-if="key === 'indentWidth' || key === 'lineWidth'" :text="t(`pages.settings.editor.${key}Help`)" />
        </div>
        <div class="space-y-1">
          <Input type="number" class="w-28" :aria-label="t(`pages.settings.editor.${key}`)" :model-value="appStore.editorConfig[key]" :min="editorRanges[key][0]" :max="editorRanges[key][1]" @update:model-value="change(key, $event)" />
          <p v-if="errors[key]" class="text-xs text-destructive-text">
            {{ errors[key] }}
          </p>
        </div>
      </div>
      <!-- Word Wrap -->
      <div class="flex items-center justify-between">
        <Label>{{ t('pages.settings.editor.wordWrap') }}</Label>
        <button
          class="ui-pressable border-2 border-transparent rounded-full inline-flex flex-shrink-0 h-6 w-11 cursor-pointer transition-colors duration-150 relative focus:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
          :class="wordWrap ? 'bg-primary' : 'bg-muted'"
          role="switch"
          :aria-label="t('pages.settings.editor.wordWrap')" :aria-checked="wordWrap"
          @click="toggleWordWrap"
        >
          <span
            class="rounded-full bg-background h-5 w-5 inline-block pointer-events-none shadow transition-transform duration-150 ease-out motion-reduce:transition-none"
            :class="wordWrap ? 'translate-x-5' : 'translate-x-0'"
          />
        </button>
      </div>

      <!-- Show Line Numbers -->
      <div class="flex items-center justify-between">
        <Label>{{ t('pages.settings.editor.showLineNumbers') }}</Label>
        <button
          class="ui-pressable border-2 border-transparent rounded-full inline-flex flex-shrink-0 h-6 w-11 cursor-pointer transition-colors duration-150 relative focus:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
          :class="showLineNumbers ? 'bg-primary' : 'bg-muted'"
          role="switch"
          :aria-label="t('pages.settings.editor.showLineNumbers')" :aria-checked="showLineNumbers"
          @click="toggleLineNumbers"
        >
          <span
            class="rounded-full bg-background h-5 w-5 inline-block pointer-events-none shadow transition-transform duration-150 ease-out motion-reduce:transition-none"
            :class="showLineNumbers ? 'translate-x-5' : 'translate-x-0'"
          />
        </button>
      </div>

      <!-- Show Minimap -->
      <div v-if="!touch" class="flex items-center justify-between">
        <Label>{{ t('pages.settings.editor.showMinimap') }}</Label>
        <button
          class="ui-pressable border-2 border-transparent rounded-full inline-flex flex-shrink-0 h-6 w-11 cursor-pointer transition-colors duration-150 relative focus:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
          :class="showMinimap ? 'bg-primary' : 'bg-muted'"
          role="switch"
          :aria-label="t('pages.settings.editor.showMinimap')" :aria-checked="showMinimap"
          @click="toggleMinimap"
        >
          <span
            class="rounded-full bg-background h-5 w-5 inline-block pointer-events-none shadow transition-transform duration-150 ease-out motion-reduce:transition-none"
            :class="showMinimap ? 'translate-x-5' : 'translate-x-0'"
          />
        </button>
      </div>
    </CardContent>
  </Card>
</template>
