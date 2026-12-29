<script setup lang="ts">
import type { Profile, Target } from './accountSecurity'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'

import { currentBcp47Locale } from '@/lang'

defineProps<{ profile: Profile, disabled: boolean }>()
defineEmits<{ select: [target: Target] }>()
const { t } = useI18n()
const lastSeen = (time: string | null) => time && Number.isFinite(Date.parse(time))
  ? t('accountSecurity.seen', {
      date: new Date(time).toLocaleString(currentBcp47Locale(), { dateStyle: 'medium', timeStyle: 'short' }),
    })
  : ''
</script>

<template>
  <div class="gap-3 grid">
    <section>
      <h3 class="font-semibold mb-1">
        {{ t('accountSecurity.mobile') }}
      </h3>
      <p class="text-xs text-muted-foreground">
        {{ t('accountSecurity.slots') }}
      </p>
      <div v-for="kind in (['phone', 'tablet'] as const)" :key="kind" class="py-2 border-b border-border flex gap-2 items-center justify-between">
        <div class="gap-1 grid min-w-0">
          <strong class="font-medium">{{ t(`accountSecurity.${kind}`) }}</strong>
          <template v-if="profile.access.mobile[kind]">
            <span class="break-words">{{ profile.access.mobile[kind].model }} · {{ profile.access.mobile[kind].platform === 'ios' ? (kind === 'phone' ? 'iOS' : 'iPadOS') : profile.access.mobile[kind].platform === 'ohos' ? 'HarmonyOS' : 'Android' }}</span>
            <span class="text-xs text-muted-foreground">{{ lastSeen(profile.access.mobile[kind].lastSeenAt) }}</span>
          </template>
          <span v-else class="text-muted-foreground">{{ t('accountSecurity.empty') }}</span>
        </div>
        <template v-if="profile.access.mobile[kind]">
          <span v-if="profile.access.mobile[kind].id === profile.currentDeviceId" class="text-primary-text font-medium">{{ t('accountSecurity.here') }}</span>
          <Button v-else :disabled="disabled" variant="outline" size="sm" type="button" @click="$emit('select', { kind: 'revoke-mobile', device: profile.access.mobile[kind] })">
            {{ t('plan.section.logout') }}
          </Button>
        </template>
      </div>
    </section>
    <section>
      <h3 class="font-semibold">
        {{ t('accountSecurity.desktop') }} · {{ profile.access.deviceUsed }}/{{ profile.access.deviceLimit }}
      </h3>
      <p v-if="!profile.desktopDevices?.length" class="text-muted-foreground mt-2">
        {{ t('accountSecurity.noDesktop') }}
      </p>
      <div v-for="device in profile.desktopDevices" :key="device.id" class="py-2 border-b border-border flex gap-2 items-center justify-between">
        <div class="gap-1 grid min-w-0">
          <span class="break-words">{{ device.name }} · {{ device.platform }}</span>
          <span class="text-xs text-muted-foreground">{{ lastSeen(device.lastSeenAt) }}</span>
        </div>
        <Button :disabled="disabled" type="button" variant="outline" size="sm" @click="$emit('select', { kind: 'revoke-desktop', device })">
          {{ t('accountSecurity.deactivate') }}
        </Button>
      </div>
    </section>
  </div>
</template>
