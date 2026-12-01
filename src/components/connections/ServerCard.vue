<script setup lang="ts">
import type { ServerConnection } from '@/store'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { ProBadge } from '@/components/upgrade'
import { useDatabaseIcon } from '@/composables/useDatabaseIcon'
import { ConnectionStatus, DatabaseType, formatServerVersion, getConnectionStrategy, useEntitlementStore } from '@/store'

const props = defineProps<{
  connection: ServerConnection
  connectionStatus: ConnectionStatus
}>()

const emit = defineEmits<{
  (e: 'connect', connection: ServerConnection): void
  (e: 'dblclick', connection: ServerConnection): void
  (e: 'edit', connection: ServerConnection): void
  (e: 'delete', connection: ServerConnection): void
  (e: 'duplicate', connection: ServerConnection): void
  (e: 'disconnect', connection: ServerConnection): void
}>()

const { t } = useI18n()
const entitlementStore = useEntitlementStore()
const { getDatabaseIcon, getDatabaseColor } = useDatabaseIcon()

const statusColor = computed(() => {
  switch (props.connectionStatus) {
    case ConnectionStatus.CONNECTED:
      return 'bg-green-600 dark:bg-green-500'
    case ConnectionStatus.CONNECTING:
      return 'bg-yellow-600 dark:bg-yellow-500 animate-pulse'
    case ConnectionStatus.ERROR:
      return 'bg-red-600 dark:bg-red-500'
    default:
      return 'bg-muted-foreground/50'
  }
})

const statusText = computed(() => {
  switch (props.connectionStatus) {
    case ConnectionStatus.CONNECTED:
      return t('common.status.connected')
    case ConnectionStatus.CONNECTING:
      return t('common.status.connecting')
    case ConnectionStatus.ERROR:
      return t('common.status.error')
    default:
      return t('common.status.disconnected')
  }
})

const connectionUrl = computed(() => {
  const { host, port, database, type, oracleOptions } = props.connection
  if (type === DatabaseType.SQLITE) {
    return host
  }
  if (type === DatabaseType.ORACLE && oracleOptions) {
    if (oracleOptions.connectionMethod === 'tns' && oracleOptions.tnsAlias) {
      return oracleOptions.tnsAlias
    }
    if (oracleOptions.connectionMethod === 'cloud_wallet') {
      return 'Cloud Wallet'
    }
  }
  const portStr = port
    ? `:${port}`
    : ''
  const dbStr = database
    ? `/${database}`
    : ''
  return `${host}${portStr}${dbStr}`
})

const strategy = computed(() => getConnectionStrategy(props.connection.type))
const strategyTooltip = computed(() => {
  switch (strategy.value) {
    case 'native': return t('components.serverCard.strategy.nativeTooltip')
    case 'jdbc-bridge': return t('components.serverCard.strategy.jdbcBridgeTooltip')
    case 'http-bridge': return t('components.serverCard.strategy.httpBridgeTooltip')
    default: return ''
  }
})

const handleConnect = () => emit('connect', props.connection)
const handleDoubleClick = () => emit('dblclick', props.connection)
const handleEdit = () => emit('edit', props.connection)
const handleDelete = () => emit('delete', props.connection)
const handleDuplicate = () => emit('duplicate', props.connection)
const handleDisconnect = () => emit('disconnect', props.connection)

const isConnected = computed(() => props.connectionStatus === ConnectionStatus.CONNECTED)
const connectTooltip = computed(() =>
  isConnected.value
    ? t('components.serverCard.actions.openEditor')
    : t('components.serverCard.actions.connect'),
)
</script>

<template>
  <Card class="cursor-pointer transition-shadow relative overflow-hidden hover:shadow-md" @dblclick="handleDoubleClick">
    <!-- Status indicator dot -->
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger as-child>
          <div
            class="rounded-full h-2 w-2 right-4 top-4 absolute"
            :class="statusColor"
          />
        </TooltipTrigger>
        <TooltipContent>
          <p>{{ statusText }}</p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>

    <div class="p-4 space-y-3">
      <!-- Database type icon -->
      <div class="flex items-start justify-between">
        <div
          class="p-1.5 rounded-lg flex h-9 w-9 items-center justify-center"
          :class="getDatabaseColor(connection.type)"
        >
          <img
            :src="getDatabaseIcon(connection.type)"
            :alt="connection.type"
            class="h-full w-full object-contain"
          >
        </div>
      </div>

      <!-- Connection name -->
      <div>
        <h3 class="text-base leading-tight font-semibold truncate">
          {{ connection.name }}
        </h3>
        <p class="text-body text-muted-foreground mt-1 truncate" :title="connectionUrl">
          {{ connectionUrl }}
        </p>
      </div>

      <!-- Tags -->
      <div class="flex flex-wrap gap-1.5">
        <Badge variant="outline" class="text-xs">
          {{ connection.type }}
        </Badge>
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger as-child>
              <Badge variant="outline" class="text-xs">
                <svg
                  v-if="strategy === 'native'"
                  xmlns="http://www.w3.org/2000/svg"
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <ellipse cx="12" cy="15" rx="6" ry="4.5" />
                  <path d="M7.5 11.8 5 9.2" />
                  <path d="M3 5.5c-.6 2 .5 3.7 2 3.7 1.6 0 2.5-1.5 2-3.4" />
                  <path d="M16.5 11.8 19 9.2" />
                  <path d="M21 5.5c.6 2-.5 3.7-2 3.7-1.6 0-2.5-1.5-2-3.4" />
                  <path d="M6 15.2 3 16" />
                  <path d="M7.2 18 4.5 20.2" />
                  <path d="M18 15.2 21 16" />
                  <path d="M16.8 18 19.5 20.2" />
                  <path d="M9.5 14.5h.01" />
                  <path d="M14.5 14.5h.01" />
                </svg>
                <svg
                  v-else-if="strategy === 'jdbc-bridge'"
                  xmlns="http://www.w3.org/2000/svg"
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M17 8h1a4 4 0 1 1 0 8h-1" />
                  <path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z" />
                  <line x1="6" x2="6" y1="2" y2="4" />
                  <line x1="10" x2="10" y1="2" y2="4" />
                  <line x1="14" x2="14" y1="2" y2="4" />
                </svg>
                <svg
                  v-else
                  xmlns="http://www.w3.org/2000/svg"
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <circle cx="12" cy="12" r="10" />
                  <line x1="2" x2="22" y1="12" y2="12" />
                  <path d="M12 2a15.3 15.3 0 1 1 0 20a15.3 15.3 0 1 1 0-20" />
                </svg>
              </Badge>
            </TooltipTrigger>
            <TooltipContent>
              <p class="max-w-xs">
                {{ strategyTooltip }}
              </p>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
        <TooltipProvider v-if="connection.serverVersion">
          <Tooltip>
            <TooltipTrigger as-child>
              <Badge variant="secondary" class="text-xs">
                {{ formatServerVersion(connection.serverVersion) }}
              </Badge>
            </TooltipTrigger>
            <TooltipContent>
              <p>
                {{ connection.serverVersion }}
              </p>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
        <Badge v-if="connection.ssl" variant="outline" class="text-xs">
          SSL
        </Badge>
        <TooltipProvider v-if="connection.sshTunnel?.enabled">
          <Tooltip>
            <TooltipTrigger as-child>
              <Badge variant="outline" class="text-xs">
                <span class="i-carbon-locked mr-0.5 h-3 w-3" />
                SSH
                <ProBadge v-if="!entitlementStore.isLocalUltimate" size="xs" class="ml-1" />
              </Badge>
            </TooltipTrigger>
            <TooltipContent>
              <p>SSH tunnel</p>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>

      <!-- Actions -->
      <div class="pt-2 border-t flex gap-2 items-center justify-end">
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger as-child>
              <Button variant="ghost" size="icon" class="h-8 w-8" :aria-label="`${connectTooltip} · ${connection.name}`" @click="handleConnect">
                <svg
                  v-if="isConnected"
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
                  <path d="M15 3h6v6" />
                  <path d="M10 14 21 3" />
                  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                </svg>
                <svg
                  v-else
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
                  <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
                  <polyline points="10 17 15 12 10 7" />
                  <line x1="15" x2="3" y1="12" y2="12" />
                </svg>
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              <p>{{ connectTooltip }}</p>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>

        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <Button variant="ghost" size="icon" class="h-8 w-8" :aria-label="t('common.actionsFor', { name: connection.name })">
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
                <circle cx="12" cy="12" r="1" />
                <circle cx="19" cy="12" r="1" />
                <circle cx="5" cy="12" r="1" />
              </svg>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              v-if="connectionStatus === ConnectionStatus.CONNECTED"
              @click="handleDisconnect"
            >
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
                class="mr-2 h-4 w-4"
              >
                <path d="M12 2v10" />
                <path d="M18.4 6.6a9 9 0 1 1-12.77.04" />
              </svg>
              {{ t('components.serverCard.actions.closeConnection') }}
            </DropdownMenuItem>
            <DropdownMenuSeparator v-if="connectionStatus === ConnectionStatus.CONNECTED" />
            <DropdownMenuItem @click="handleEdit">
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
                class="mr-2 h-4 w-4"
              >
                <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
                <path d="m15 5 4 4" />
              </svg>
              {{ t('components.serverCard.actions.edit') }}
            </DropdownMenuItem>
            <DropdownMenuItem @click="handleDuplicate">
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
                class="mr-2 h-4 w-4"
              >
                <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
              </svg>
              {{ t('components.serverCard.actions.duplicate') }}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem class="text-destructive-text focus:text-destructive-text" @click="handleDelete">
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
                class="mr-2 h-4 w-4"
              >
                <path d="M3 6h18" />
                <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
                <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
                <line x1="10" x2="10" y1="11" y2="17" />
                <line x1="14" x2="14" y1="11" y2="17" />
              </svg>
              {{ t('components.serverCard.actions.delete') }}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  </Card>
</template>
