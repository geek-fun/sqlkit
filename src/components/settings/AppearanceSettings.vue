<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { isOhos } from '@/mobile/platform'
import { LanguageType, ThemeType, useAppStore } from '@/store/appStore'

const { t } = useI18n()
const appStore = useAppStore()
// --- Theme ---
const currentTheme = computed(() => appStore.themeType)

const themeOptions = [
  {
    value: ThemeType.AUTO,
    label: () => t('pages.settings.general.themes.system'),
  },
  {
    value: ThemeType.DARK,
    label: () => t('pages.settings.general.themes.dark'),
  },
  {
    value: ThemeType.LIGHT,
    label: () => t('pages.settings.general.themes.light'),
  },
]

const handleThemeChange = (theme: ThemeType) => appStore.setThemeType(theme)

// --- Language ---
const currentLanguage = computed(() => appStore.languageType)

const languageOptions = [
  {
    value: LanguageType.AUTO,
    label: () => t('pages.settings.general.languages.auto'),
  },
  {
    value: LanguageType.EN_US,
    label: () => t('pages.settings.general.languages.enUS'),
  },
  {
    value: LanguageType.ZH_CN,
    label: () => t('pages.settings.general.languages.zhCN'),
  },
  {
    value: LanguageType.ZH_TW,
    label: () => t('pages.settings.general.languages.zhTW'),
  },
  {
    value: LanguageType.PT_BR,
    label: () => t('pages.settings.general.languages.ptBR'),
  },
  {
    value: LanguageType.JA_JP,
    label: () => t('pages.settings.general.languages.jaJP'),
  },
  {
    value: LanguageType.KO_KR,
    label: () => t('pages.settings.general.languages.koKR'),
  },
  {
    value: LanguageType.ES_ES,
    label: () => t('pages.settings.general.languages.esES'),
  },
]

const handleLanguageChange = (value: string) => {
  if (Object.values(LanguageType).includes(value as LanguageType))
    appStore.setLanguageType(value as LanguageType)
}
</script>

<template>
  <!-- Theme selector -->
  <div class="space-y-3">
    <Label>{{ t('pages.settings.general.theme') }}</Label>
    <div class="gap-4 grid grid-cols-3">
      <button
        v-for="opt in themeOptions"
        :key="opt.value" :aria-pressed="currentTheme === opt.value"
        class="p-2 border-2 rounded-lg cursor-pointer transition-colors relative focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        :class="currentTheme === opt.value
          ? 'border-primary'
          : 'border-border hover:border-muted-foreground'"
        @click="handleThemeChange(opt.value)"
      >
        <div class="mb-2 rounded flex overflow-hidden" :class="isOhos ? 'h-16' : 'h-24'">
          <div
            v-for="mode in opt.value === ThemeType.AUTO ? [ThemeType.DARK, ThemeType.LIGHT] : [opt.value]"
            :key="mode"
            class="theme-preview bg-background flex flex-1 h-full overflow-hidden"
            :class="mode === ThemeType.LIGHT ? 'light' : 'dark'"
            aria-hidden="true"
          >
            <div class="p-1 bg-chrome flex flex-col gap-1 w-6">
              <div v-for="item in 3" :key="item" class="rounded-sm bg-muted-foreground/40 h-3 w-3" />
            </div>
            <div class="p-2 flex-1 space-y-1.5">
              <div class="rounded bg-muted-foreground/30 h-2" />
              <div class="rounded bg-muted-foreground/30 h-2 w-3/4" />
              <div class="rounded bg-muted-foreground/30 h-2 w-1/2" />
              <div class="rounded bg-muted h-2 w-5/6" />
            </div>
          </div>
        </div>
        <!-- Selected checkmark -->
        <div
          v-if="currentTheme === opt.value"
          class="rounded-full bg-primary flex h-5 w-5 items-center right-2 top-2 justify-center absolute"
        >
          <span class="i-carbon-checkmark text-primary-foreground h-3 w-3" />
        </div>
        <p class="text-sm font-medium text-center">
          {{ opt.label() }}
        </p>
      </button>
    </div>
  </div>

  <!-- Language selector -->
  <div class="space-y-3">
    <Label>{{ t('pages.settings.general.language') }}</Label>
    <RadioGroup
      :model-value="currentLanguage"
      class="grid"
      :class="isOhos ? 'language-options gap-2' : 'gap-3 grid-cols-2 sm:grid-cols-4'"
      :aria-label="t('pages.settings.general.languageSelect')"
      @update:model-value="handleLanguageChange($event as string)"
    >
      <label
        v-for="langOpt in languageOptions"
        :key="langOpt.value"
        class="ui-pressable px-3 py-2.5 border rounded-lg flex gap-2.5 min-w-0 cursor-pointer transition-[border-color,background-color,box-shadow] duration-150 items-center focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-1 motion-reduce:transition-none"
        :class="currentLanguage === langOpt.value
          ? 'border-primary bg-primary/5 shadow-sm ring-1 ring-primary/20'
          : 'border-input hover:border-primary/50 hover:bg-accent/50'"
      >
        <RadioGroupItem
          :id="`lang-${langOpt.value}`"
          :value="langOpt.value"
          :aria-labelledby="`lang-${langOpt.value}-label`"
          class="shrink-0"
        />
        <span
          :id="`lang-${langOpt.value}-label`"
          class="text-sm font-medium min-w-0 cursor-pointer"
          :class="isOhos ? 'break-words' : 'truncate'"
          :title="langOpt.label()"
        >{{ langOpt.label() }}</span>
      </label>
    </RadioGroup>
  </div>
</template>

<style scoped>
.language-options {
  grid-template-columns: repeat(auto-fit, minmax(min(184px, 100%), 1fr));
}
</style>
