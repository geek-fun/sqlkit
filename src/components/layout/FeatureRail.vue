<script setup lang="ts">
import { openUrl } from '@tauri-apps/plugin-opener'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRoute } from 'vue-router'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import ProBadge from '@/components/upgrade/ProBadge.vue'
import { useLiquidIndicator } from '@/composables/useLiquidIndicator'
import { openOhosLink } from '@/mobile/ohos'
import { dragRegion, isOhos } from '@/mobile/platform'

const props = defineProps<{
  hideDivider?: boolean
  showProDots?: boolean
  touch?: boolean
  compact?: boolean
}>()

const emit = defineEmits<{ externalError: [] }>()
const route = useRoute()
const openRepository = () => isOhos
  ? openOhosLink('repository')
  : openUrl('https://github.com/geek-fun/sqlkit').catch(() => emit('externalError'))

const menuItems = [
  {
    id: 'connections',
    label: 'Connections',
    titleKey: 'pages.connections.title',
    icon: 'dns',
    path: '/connections',
  },
  // free page — only the ER-diagram action inside it is Ultimate-gated
  {
    id: 'queries',
    label: 'Queries',
    titleKey: 'pages.queries.title',
    icon: 'code',
    path: '/queries',
  },
  {
    id: 'data-studio',
    label: 'Data Studio',
    icon: 'smart_toy',
    path: '/data-studio',
    gated: true,
  },
  {
    id: 'history',
    label: 'History',
    titleKey: 'pages.history.title',
    icon: 'history',
    path: '/history',
  },
  {
    id: 'github',
    label: 'GitHub',
    icon: 'github',
    path: '',
  },
]

const isActive = (path: string) => route.path === path
const { t } = useI18n()

const visibleItems = computed(() => props.compact
  ? menuItems.filter(item => item.id !== 'github')
  : menuItems)
const labelFor = (item: typeof menuItems[number]) => props.touch && item.titleKey
  ? t(item.titleKey)
  : item.label
const railRef = ref<HTMLElement | null>(null)
const navRef = ref<HTMLElement | null>(null)
const {
  visible: navIndicatorVisible,
  isMoving: navIndicatorMoving,
  indicatorStyle: navIndicatorStyle,
} = useLiquidIndicator({
  containerRef: railRef,
  scrollRef: navRef,
  getActiveElement: () => railRef.value?.querySelector<HTMLElement>('button[aria-current="page"]') ?? null,
  watchSources: [
    () => route.path,
    () => props.compact,
  ],
})
</script>

<template>
  <aside
    ref="railRef"
    class="app-rail bg-chrome flex flex-shrink-0 flex-col h-full w-[var(--app-nav-rail-width)] relative"
    :class="{ 'app-rail--seamless': props.hideDivider }"
  >
    <span
      v-show="navIndicatorVisible"
      aria-hidden="true"
      class="nav-liquid-pill border border-border rounded-md bg-background pointer-events-none shadow-sm left-0 top-0 absolute z-0 dark:bg-[hsl(var(--selection))]"
      :class="{ 'nav-liquid-pill--moving': navIndicatorMoving }"
      :style="navIndicatorStyle"
    />

    <!-- Top clearance for macOS traffic lights (0px on other platforms / fullscreen) -->
    <div v-if="!touch" class="shrink-0 h-[var(--app-rail-top-inset,0px)]" :data-tauri-drag-region="dragRegion" aria-hidden="true" />

    <!-- User identity (was the logo; the app mark moved to the title bar) -->
    <div class="rail-identity flex h-12 items-center justify-center relative z-10">
      <slot />
    </div>

    <!-- Navigation -->
    <nav ref="navRef" aria-label="SqlKit" class="px-1.5 py-3 flex-1 relative z-10 overflow-y-auto space-y-1.5">
      <TooltipProvider disable-hoverable-content>
        <RouterLink
          v-for="item in visibleItems"
          :key="item.id"
          :to="item.path"
          custom
          #="{ navigate }"
        >
          <Tooltip>
            <TooltipTrigger as-child>
              <button
                class="ui-pressable mx-auto border rounded-md flex h-9 w-9 cursor-pointer transition-[background-color,color,border-color,box-shadow] duration-150 items-center justify-center relative focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring motion-reduce:transition-none" :class="[
                  item.id === 'github'
                    ? 'border-transparent text-muted-foreground hover:bg-secondary/75 hover:text-foreground'
                    : isActive(item.path)
                      ? navIndicatorVisible
                        ? 'border-transparent bg-transparent text-primary-text'
                        : 'bg-background dark:bg-[hsl(var(--selection))] text-primary-text border-border shadow-sm'
                      : 'border-transparent text-muted-foreground hover:bg-secondary/75 hover:text-foreground',
                ]"
                :aria-label="labelFor(item)"
                :aria-current="item.id !== 'github' && isActive(item.path) ? 'page' : undefined"
                @click="item.id === 'github' ? openRepository() : navigate()"
              >
                <ProBadge
                  v-if="showProDots && item.gated"
                  size="dot"
                  class="right-0.5 top-0.5 absolute"
                />
                <!-- DNS icon -->
                <svg
                  v-if="item.icon === 'dns'"
                  xmlns="http://www.w3.org/2000/svg"
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <ellipse cx="12" cy="5" rx="9" ry="3" />
                  <path d="M3 5v14a9 3 0 0 0 18 0V5" />
                  <path d="M3 12a9 3 0 0 0 18 0" />
                </svg>

                <!-- Import/Export icon -->
                <svg
                  v-if="item.icon === 'import_export'"
                  xmlns="http://www.w3.org/2000/svg"
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M12 3v18" />
                  <path d="m8 7 4-4 4 4" />
                  <path d="m16 17-4 4-4-4" />
                </svg>

                <!-- Smart Toy / AI icon -->
                <svg
                  v-if="item.icon === 'smart_toy'"
                  xmlns="http://www.w3.org/2000/svg"
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <rect x="3" y="11" width="18" height="10" rx="2" />
                  <circle cx="12" cy="5" r="2" />
                  <path d="M12 7v4" />
                  <line x1="8" y1="16" x2="8" y2="16" />
                  <line x1="16" y1="16" x2="16" y2="16" />
                </svg>

                <!-- Code icon -->
                <svg
                  v-if="item.icon === 'code'"
                  xmlns="http://www.w3.org/2000/svg"
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <polyline points="16 18 22 12 16 6" />
                  <polyline points="8 6 2 12 8 18" />
                </svg>

                <!-- History icon -->
                <svg
                  v-if="item.icon === 'history'"
                  xmlns="http://www.w3.org/2000/svg"
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <circle cx="12" cy="12" r="10" />
                  <polyline points="12 6 12 12 16 14" />
                </svg>

                <!-- GitHub icon -->
                <span v-if="item.icon === 'github'" class="i-lucide-github h-5 w-5" />
                <span v-if="compact" class="rail-caption">{{ labelFor(item) }}</span>
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">
              <p>{{ labelFor(item) }}</p>
            </TooltipContent>
          </Tooltip>
        </RouterLink>
      </TooltipProvider>
    </nav>

    <!-- Bottom actions -->
    <div class="rail-settings px-2 py-3 relative z-10 space-y-2">
      <TooltipProvider>
        <RouterLink to="/settings" custom #="{ navigate }">
          <Tooltip>
            <TooltipTrigger as-child>
              <button
                class="ui-pressable mx-auto border rounded-md flex h-9 w-9 cursor-pointer transition-[background-color,color,border-color,box-shadow] duration-150 items-center justify-center focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring motion-reduce:transition-none" :class="[
                  isActive('/settings')
                    ? navIndicatorVisible
                      ? 'border-transparent bg-transparent text-primary-text'
                      : 'bg-background dark:bg-[hsl(var(--selection))] text-primary-text border-border shadow-sm'
                    : 'border-transparent text-muted-foreground hover:bg-secondary/75 hover:text-foreground',
                ]"
                :aria-label="t('common.settings')"
                :aria-current="isActive('/settings') ? 'page' : undefined"
                @click="navigate"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path
                    d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"
                  />
                  <circle cx="12" cy="12" r="3" />
                </svg>
                <span v-if="compact" class="rail-caption">{{ t('common.settings') }}</span>
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">
              <p>{{ t('common.settings') }}</p>
            </TooltipContent>
          </Tooltip>
        </RouterLink>
      </TooltipProvider>
    </div>
  </aside>
</template>

<style scoped>
.app-rail {
  border-right: 0.5px solid var(--workspace-divider);
  transition: border-right-color var(--app-leading-motion, 0ms);
}

.app-rail--seamless {
  border-right-color: transparent;
}

@supports not (border-width: 0.5px) {
  .app-rail {
    border-right-width: 1px;
  }
}

.nav-liquid-pill {
  transform-origin: center center;
  transition: box-shadow 180ms ease-out;
}

.nav-liquid-pill--moving {
  will-change: transform, width, height;
  box-shadow: var(--liquid-sheen);
}

@media (prefers-reduced-motion: reduce) {
  .app-rail,
  .nav-liquid-pill {
    transition: none;
  }
}
</style>
