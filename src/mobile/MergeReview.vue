<script setup lang="ts">
import type { Merge } from './accountSecurity'
import { useI18n } from 'vue-i18n'

defineProps<{ preview: Merge }>()
const { t, te } = useI18n()
</script>

<template>
  <section class="gap-3 grid">
    <div v-for="key in (['keep', 'remove'] as const)" :key="key" class="pb-3 border-b border-border gap-1 grid">
      <strong class="font-semibold break-words">{{ t(`accountSecurity.${key}`) }} · {{ preview[key].email || preview[key].accountId }}</strong>
      <span v-if="preview.keep.email && preview.keep.email === preview.remove.email" class="text-xs break-all">{{ preview[key].accountId }}</span>
      <span>{{ preview[key].methods.map(method => method === 'password' ? t('mobileAccount.password') : method === 'google' ? 'Google' : 'Apple').join(' · ') }}</span>
      <span class="text-xs text-muted-foreground">{{ t('accountSecurity.desktop') }} {{ preview[key].desktop }} · {{ t('accountSecurity.mobile') }} {{ preview[key].mobile }}</span>
      <span class="text-xs text-muted-foreground">{{ t('accountSecurity.history', { trials: preview[key].trials.length, objects: preview[key].cloudObjects }) }}</span>
      <span v-for="(item, i) in preview[key].subscriptions" :key="i" class="break-words">
        {{ item.source }} · {{ item.plan }} · {{ item.status }}
        <strong v-if="item.renewalPossible"> · {{ t('accountSecurity.renew') }}</strong>
      </span>
    </div>
    <p v-if="preview.reason" role="alert">
      <span v-if="te(`accountSecurity.${preview.reason}`)">{{ t(`accountSecurity.${preview.reason}`) }}</span> {{ t('accountSecurity.blocked') }}
    </p>
    <p v-else>
      {{ t('accountSecurity.loss') }}
    </p>
  </section>
</template>
