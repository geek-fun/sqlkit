<script setup lang="ts">
import { useEntitlementStore } from '@/store/entitlementStore'
import FeatureRail from './FeatureRail.vue'
import UserMenu from './UserMenu.vue'

defineProps<{ hideDivider?: boolean }>()
const entitlement = useEntitlementStore()
</script>

<template>
  <FeatureRail :hide-divider="hideDivider" :show-pro-dots="!entitlement.isLocalUltimate">
    <UserMenu />
  </FeatureRail>
</template>
