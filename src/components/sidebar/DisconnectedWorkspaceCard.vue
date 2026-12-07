<script setup lang="ts">
import type { ServerConnection } from '@/store'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { ProBadge } from '@/components/upgrade'
import { useDatabaseIcon } from '@/composables/useDatabaseIcon'
import { formatConnectionUrl, formatServerVersion, useEntitlementStore } from '@/store'

const props = defineProps<{
  connection?: ServerConnection
  statusLabel: string
  connecting: boolean
  failed: boolean
}>()

const emit = defineEmits<{
  reconnect: []
}>()

const { t } = useI18n()
const entitlementStore = useEntitlementStore()
const { getDatabaseIcon, getDatabaseColor } = useDatabaseIcon()

const connectionUrl = computed(() => (props.connection
  ? formatConnectionUrl(props.connection)
  : ''))
const sslEnabled = computed(() => Boolean(props.connection?.ssl?.mode && props.connection.ssl.mode !== 'disable'))
const formattedVersion = computed(() =>
  props.connection?.serverVersion
    ? formatServerVersion(props.connection.serverVersion)
    : '',
)
</script>

<template>
  <div class="disconnected-workspace-card m-3 p-3 border rounded-lg bg-card shrink-0">
    <template v-if="connection">
      <div class="flex gap-2.5 items-start">
        <div
          class="rounded-md flex shrink-0 h-7 w-7 items-center justify-center"
          :class="getDatabaseColor(connection.type)"
        >
          <img
            :src="getDatabaseIcon(connection.type)"
            :alt="connection.type"
            class="h-4 w-4 object-contain"
          >
        </div>
        <div class="flex-1 min-w-0">
          <p class="text-body text-foreground leading-tight font-semibold truncate" :title="connection.name">
            {{ connection.name }}
          </p>
          <p
            v-if="connectionUrl"
            class="text-caption text-muted-foreground mt-0.5 truncate"
            :title="connectionUrl"
          >
            {{ connectionUrl }}
          </p>
        </div>
      </div>

      <TooltipProvider :delay-duration="300" disable-hoverable-content>
        <div class="mt-2.5 flex flex-wrap gap-1">
          <Badge variant="outline" class="text-caption font-medium px-1.5 py-0">
            {{ connection.type }}
          </Badge>
          <Tooltip v-if="connection.serverVersion">
            <TooltipTrigger as-child>
              <Badge variant="secondary" class="text-caption font-medium px-1.5 py-0">
                {{ formattedVersion }}
              </Badge>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              <p>{{ connection.serverVersion }}</p>
            </TooltipContent>
          </Tooltip>
          <Badge v-if="sslEnabled" variant="outline" class="text-caption font-medium px-1.5 py-0">
            SSL
          </Badge>
          <Tooltip v-if="connection.sshTunnel?.enabled">
            <TooltipTrigger as-child>
              <Badge variant="outline" class="text-caption font-medium px-1.5 py-0 gap-0.5">
                <span class="i-carbon-locked h-2.5 w-2.5" aria-hidden="true" />
                SSH
                <ProBadge v-if="!entitlementStore.isLocalUltimate" size="xs" class="ml-0.5" />
              </Badge>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              <p>SSH tunnel</p>
            </TooltipContent>
          </Tooltip>
        </div>
      </TooltipProvider>
    </template>

    <div role="status" :class="connection ? 'disconnected-card-divider mt-2.5 pt-2.5' : ''">
      <div class="flex gap-1.5 items-center">
        <span
          v-if="failed"
          class="i-lucide-circle-alert text-destructive-text shrink-0 h-3.5 w-3.5"
          aria-hidden="true"
        />
        <span
          v-else
          class="i-lucide-unplug text-muted-foreground shrink-0 h-3.5 w-3.5"
          aria-hidden="true"
        />
        <h2
          class="text-xs font-medium"
          :class="failed ? 'text-destructive-text' : 'text-foreground'"
        >
          {{ statusLabel }}
        </h2>
      </div>
      <p class="text-caption text-muted-foreground leading-relaxed mt-1">
        {{ t('pages.queries.workspace.offlineHelp') }}
      </p>
    </div>

    <div class="mt-3 flex justify-end">
      <Button
        size="sm"
        class="text-xs gap-1.5 aria-disabled:opacity-65 aria-disabled:cursor-wait"
        :aria-disabled="connecting"
        @click="emit('reconnect')"
      >
        <span
          class="i-lucide-rotate-cw shrink-0 h-3.5 w-3.5"
          :class="{ 'motion-safe:animate-spin': connecting }"
          aria-hidden="true"
        />
        {{ t('pages.queries.workspace.reconnect') }}
      </Button>
    </div>
  </div>
</template>

<style scoped>
.disconnected-card-divider {
  border-top: 0.5px solid var(--workspace-divider, hsl(var(--border)));
}

@supports not (border-width: 0.5px) {
  .disconnected-card-divider {
    border-top-width: 1px;
  }
}
</style>
