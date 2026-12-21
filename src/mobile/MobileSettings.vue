<script setup lang="ts">
import type { Profile } from './sql'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useRoute, useRouter } from 'vue-router'
import AppearanceSettings from '@/components/settings/AppearanceSettings.vue'
import EditorSettings from '@/components/settings/EditorSettings.vue'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { version } from '../../package.json'
import { labels as m } from './messages'
import { engines } from './sql'

defineProps<{ profiles: Profile[], count: number, showRepository: boolean }>()
const emit = defineEmits<{ externalError: [] }>()
const route = useRoute()
const router = useRouter()
const repository = () => openUrl('https://github.com/geek-fun/sqlkit').catch(() => emit('externalError'))
</script>

<template>
  <div class="scroll pad mobile-settings">
    <Tabs class="measure" :model-value="String(route.query.tab || 'general')" @update:model-value="router.replace({ name: 'settings', query: { tab: String($event) } })">
      <div class="overflow-x-auto">
        <TabsList class="h-auto w-max">
          <TabsTrigger value="general">
            {{ $t('pages.settings.general.title') }}
          </TabsTrigger>
          <TabsTrigger value="editor">
            {{ $t('pages.settings.editor.title') }}
          </TabsTrigger>
          <TabsTrigger value="account">
            {{ $t('plan.tab') }}
          </TabsTrigger>
          <TabsTrigger value="about">
            {{ $t('pages.settings.about.title') }}
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="general">
        <Card>
          <CardContent class="pt-6 space-y-5">
            <AppearanceSettings />
          </CardContent>
        </Card>
      </TabsContent>
      <TabsContent value="editor">
        <EditorSettings touch />
      </TabsContent>
      <TabsContent value="account">
        <Card>
          <CardContent class="pt-6 space-y-4">
            <p>{{ m.localAccount }}</p>
            <h2>{{ m.connections }} · {{ profiles.length }}</h2>
            <small v-for="(name, engine) in engines" :key="engine">{{ name }} · {{ profiles.filter(p => p.engine === engine).length }}</small>
            <small>{{ m.sessions }} · {{ count }}</small>
            <p class="hint">
              {{ m.session }} {{ m.local }}
            </p>
          </CardContent>
        </Card>
      </TabsContent>
      <TabsContent value="about">
        <Card>
          <CardContent class="pt-6 space-y-4">
            <h2>SqlKit · {{ version }}</h2>
            <Button v-if="showRepository" variant="outline" @click="repository">
              GitHub
            </Button>
          </CardContent>
        </Card>
      </TabsContent>
    </Tabs>
  </div>
</template>
