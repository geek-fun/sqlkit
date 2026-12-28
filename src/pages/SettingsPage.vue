<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { SettingsAbout } from '@/components/settings/about'
// Separator is rendered inline as a styled div
import AppearanceSettings from '@/components/settings/AppearanceSettings.vue'
import EditorSettings from '@/components/settings/EditorSettings.vue'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PaidGate, ProBadge } from '@/components/upgrade'
import { hasDesktopShell, isMobile, isOhos } from '@/mobile/platform'
import { useAppStore } from '@/store/appStore'
import { useEntitlementStore } from '@/store/entitlementStore'
import AiSettings from '@/views/setting/ai-settings.vue'
import BridgeStatus from '@/views/setting/bridge-status.vue'
import JreDriverSection from '@/views/setting/jre-driver-section.vue'
import McpBridge from '@/views/setting/mcp-bridge.vue'
import PlanSection from '@/views/setting/plan-section.vue'

const appStore = useAppStore()
const { t, locale: _locale } = useI18n()
const entitlementStore = useEntitlementStore()
const route = useRoute()
const activeTab = ref(route.query.tab === 'ai'
  ? 'ai'
  : 'general')
watch(() => route.query.tab, tab => activeTab.value = tab === 'ai'
  ? 'ai'
  : 'general')

const preferencesSaved = ref(false)
watch(() => [
  appStore.themeType,
  appStore.languageType,
  appStore.editorConfig,
  appStore.queryConfig,
], () => {
  preferencesSaved.value = true
}, { deep: true })
const defaultLimitInput = ref(String(appStore.queryConfig.defaultLimit))
const defaultLimitError = ref('')

function handleDefaultLimitChange(val: string | number) {
  defaultLimitInput.value = String(val)
  const num = Number(val)
  if (!Number.isInteger(num) || num < 10 || num > 10000) {
    defaultLimitError.value = t('pages.settings.query.defaultLimitError')
  }
  else {
    defaultLimitError.value = ''
    appStore.setDefaultLimit(num)
  }
}

const queryTimeoutInput = ref(String(Math.round(appStore.queryConfig.queryTimeout / 1000)))
const queryTimeoutError = ref('')

function handleQueryTimeoutChange(val: string | number) {
  queryTimeoutInput.value = String(val)
  const num = Number(val)
  if (!Number.isInteger(num) || num < 1 || num > 300) {
    queryTimeoutError.value = t('pages.settings.query.queryTimeoutError')
  }
  else {
    queryTimeoutError.value = ''
    appStore.setQueryTimeout(num * 1000)
  }
}

const autoSave = computed(() => appStore.queryConfig.autoSave)
const toggleAutoSave = () => appStore.setAutoSave(!appStore.queryConfig.autoSave)
</script>

<template>
  <div class="flex flex-col h-full">
    <Teleport v-if="preferencesSaved" to="#app-main-bar-actions" defer>
      <span class="text-xs text-muted-foreground flex gap-1.5 items-center" role="status"><span class="i-lucide-circle-check text-success h-3.5 w-3.5" aria-hidden="true" />{{ t('pages.settings.feedback.saved') }}</span>
    </Teleport>

    <!-- Tabbed settings content -->
    <Tabs
      v-model="activeTab"
      class="settings-content flex-1 min-h-0 overflow-y-auto"
      :class="isOhos ? 'px-4 py-3' : 'px-6 py-4'"
    >
      <div class="mx-auto max-w-4xl">
        <TabsList class="flex-wrap h-auto max-w-full justify-start" :class="isOhos ? 'mb-3' : 'mb-6'">
          <TabsTrigger value="general">
            {{ t('pages.settings.general.title') }}
          </TabsTrigger>
          <TabsTrigger value="editor">
            {{ t('pages.settings.editor.title') }}
          </TabsTrigger>
          <TabsTrigger value="query">
            {{ t('pages.settings.query.title') }}
          </TabsTrigger>
          <TabsTrigger value="ai" class="gap-1.5">
            {{ t('pages.settings.ai.tabLabel') }}
            <ProBadge v-if="!entitlementStore.isLocalUltimate" size="dot" />
          </TabsTrigger>
          <TabsTrigger v-if="hasDesktopShell" value="mcp" class="gap-1.5">
            {{ t('pages.settings.mcp.title') }}
            <ProBadge v-if="!entitlementStore.isLocalUltimate" size="dot" />
          </TabsTrigger>
          <TabsTrigger v-if="hasDesktopShell" value="jre">
            {{ t('pages.settings.jre.title') }}
          </TabsTrigger>
        </TabsList>

        <!-- General Tab -->
        <TabsContent value="general" class="mt-0 space-y-6">
          <Card>
            <CardContent :class="isOhos ? 'p-4 space-y-4' : 'pt-6 space-y-6'">
              <AppearanceSettings />
            </CardContent>
          </Card>
          <section aria-labelledby="settings-account-plan-title" class="space-y-3">
            <h2 id="settings-account-plan-title" class="text-base font-semibold">
              {{ t('plan.section.title') }}
            </h2>
            <PlanSection />
          </section>
          <SettingsAbout />
        </TabsContent>

        <!-- Editor Tab -->
        <TabsContent value="editor" class="mt-0">
          <EditorSettings :touch="isMobile" />
        </TabsContent>

        <!-- Query Tab -->
        <TabsContent value="query" class="mt-0">
          <Card>
            <CardContent class="pt-6 space-y-5">
              <!-- Default Row Limit -->
              <div class="flex gap-4 items-center justify-between">
                <Label>{{ t('pages.settings.query.defaultLimit') }}</Label>
                <div class="space-y-1">
                  <Input
                    type="number"
                    :model-value="defaultLimitInput"
                    min="10"
                    max="10000"
                    class="w-32"
                    @update:model-value="handleDefaultLimitChange($event)"
                  />
                  <p v-if="defaultLimitError" class="text-xs text-destructive-text">
                    {{ defaultLimitError }}
                  </p>
                </div>
              </div>

              <!-- Query Timeout -->
              <div class="flex gap-4 items-center justify-between">
                <Label>{{ t('pages.settings.query.queryTimeout') }}</Label>
                <div class="space-y-1">
                  <Input
                    type="number"
                    :model-value="queryTimeoutInput"
                    min="1"
                    max="300"
                    class="w-32"
                    @update:model-value="handleQueryTimeoutChange($event)"
                  />
                  <p v-if="queryTimeoutError" class="text-xs text-destructive-text">
                    {{ queryTimeoutError }}
                  </p>
                </div>
              </div>

              <!-- Auto Save -->
              <div class="flex items-center justify-between">
                <Label>{{ t('pages.settings.query.autoSave') }}</Label>
                <button
                  class="ui-pressable border-2 border-transparent rounded-full inline-flex flex-shrink-0 h-6 w-11 cursor-pointer transition-colors duration-150 relative focus:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                  :class="autoSave ? 'bg-primary' : 'bg-muted'"
                  role="switch"
                  :aria-checked="autoSave"
                  @click="toggleAutoSave"
                >
                  <span
                    class="rounded-full bg-background h-5 w-5 inline-block pointer-events-none shadow transition-transform duration-150 ease-out motion-reduce:transition-none"
                    :class="autoSave ? 'translate-x-5' : 'translate-x-0'"
                  />
                </button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <!-- AI Tab -->
        <TabsContent value="ai" class="mt-0">
          <PaidGate feature="ai">
            <AiSettings />
          </PaidGate>
        </TabsContent>

        <!-- MCP Bridge Tab -->
        <TabsContent v-if="hasDesktopShell" value="mcp" class="mt-0 space-y-6">
          <!-- Bridge status stays outside the gate: users without an active
                 subscription need the "why is it stopped" answer most. -->
          <BridgeStatus />
          <PaidGate feature="mcp_bridge">
            <McpBridge />
          </PaidGate>
        </TabsContent>

        <!-- JRE & Drivers Tab -->
        <TabsContent v-if="hasDesktopShell" value="jre" class="mt-0">
          <JreDriverSection />
        </TabsContent>
      </div>
    </Tabs>
  </div>
</template>

<style scoped>
input[type='number']::-webkit-inner-spin-button,
input[type='number']::-webkit-outer-spin-button {
  cursor: pointer;
}
</style>
