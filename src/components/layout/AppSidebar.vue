<script setup lang="ts">
import { useWindowSize } from '@vueuse/core'
import { isMobile } from '@/mobile/platform'
import { useEntitlementStore } from '@/store/entitlementStore'
import FeatureRail from './FeatureRail.vue'
import UserMenu from './UserMenu.vue'

defineProps<{ hideDivider?: boolean }>()
const { width } = useWindowSize()
const entitlement = useEntitlementStore()
</script>

<template>
  <FeatureRail :touch="isMobile" :compact="isMobile && width < 600" :hide-divider="hideDivider" :show-pro-dots="!entitlement.isLocalUltimate">
    <UserMenu />
  </FeatureRail>
</template>
