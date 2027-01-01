<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { LegalLinks } from '@/components/legal'
import { Button } from '@/components/ui/button'
import { currentBcp47Locale } from '@/lang'
import { useEntitlementStore } from '@/store/entitlementStore'
import { useHuaweiBilling } from './huaweiBilling'

const billing = useHuaweiBilling()
const plan = useEntitlementStore()
const { t } = useI18n()
const refreshing = ref(false)
const status = computed(() => billing.status)
const showPlans = computed(() => status.value.action === 'plans')
const hasOffers = computed(() => showPlans.value && billing.products.length > 0)
const recover = computed(() => status.value.action === 'recover')
const feedback = computed(() => ['active', 'pending'].includes(billing.message)
  ? ''
  : billing.message)
const renewal = computed(() => status.value.detail === 'stops' || status.value.detail === 'renews')
const date = computed(() => {
  const until = Date.parse(status.value.until ?? '')
  return Number.isFinite(until)
    ? new Date(until).toLocaleDateString(currentBcp47Locale(), { dateStyle: 'long' })
    : ''
})
const refresh = async () => {
  if (refreshing.value || billing.pending)
    return
  refreshing.value = true
  try {
    await plan.refreshEntitlement(true)
  }
  finally {
    refreshing.value = false
  }
}
onMounted(() => {
  if (!billing.pending && (!plan.view || plan.view.cached || plan.view.lastError || (plan.view.fetchedAtMs && Date.now() - plan.view.fetchedAtMs > 300000)))
    void refresh()
})
onBeforeUnmount(billing.closeOffers)
</script>

<template>
  <section class="pt-3 border-t gap-3 grid min-w-0" :aria-busy="refreshing || !!billing.pending">
    <div class="gap-1 grid min-w-0" aria-live="polite">
      <strong v-if="recover">{{ t('huawei.pending') }}</strong>
      <strong v-else-if="status.title === 'unknown'">{{ t('huawei.unconfirmed') }}</strong>
      <strong v-else-if="renewal">{{ t(`huawei.${status.detail}`) }}</strong>
      <strong v-else>{{ t(`plan.state.${status.title}`) }}</strong>
      <p v-if="renewal" class="text-sm text-muted-foreground">
        {{ t(`plan.state.${status.title}`) }}<template v-if="date">
          · {{ t('plan.section.expiresAt', { time: date }) }}
        </template>
      </p>
      <p v-else-if="status.detail && status.title !== 'unknown'" class="text-sm text-muted-foreground">
        {{ t(`huawei.${status.detail}`, { date }) }}
      </p>
      <p v-if="date && status.detail === 'unconfirmed'" class="text-xs text-muted-foreground">
        {{ t('plan.section.expiresAt', { time: date }) }}
      </p>
    </div>
    <fieldset :disabled="refreshing || billing.accountBusy || !!billing.pending" class="gap-2 grid min-w-0">
      <Button v-if="status.action === 'manage'" variant="outline" @click="billing.run('manage')">
        {{ t('plan.section.manage') }}
      </Button>
      <p v-else-if="status.action === 'otherStore'" class="text-xs text-muted-foreground">
        {{ t('huawei.otherStore') }}
      </p>
      <Button v-else-if="status.action === 'refresh'" variant="outline" @click="refresh">
        {{ t('plan.section.refresh') }}
      </Button>
      <template v-if="showPlans">
        <p v-if="hasOffers || billing.terms.length" class="text-xs text-muted-foreground">
          {{ t('huawei.shared') }}
        </p>
        <ul v-if="billing.terms.length" class="text-sm flex flex-wrap gap-x-4">
          <li v-for="term in billing.terms" :key="term">
            {{ t(`huawei.terms.${term}`) }}
          </li>
        </ul>
        <Button v-if="!hasOffers" variant="outline" @click="billing.run('products')">
          {{ t(billing.terms.length ? 'huawei.retryPrices' : 'huawei.plans') }}
        </Button>
        <template v-else>
          <p class="text-xs text-muted-foreground">
            {{ t('huawei.notice') }}
          </p>
          <LegalLinks />
          <Button v-for="item in billing.products" :key="item.sku" variant="outline" @click="billing.run('buy', item.sku)">
            {{ t(`huawei.${item.period}`, { price: item.price }) }}
          </Button>
        </template>
      </template>
      <p v-if="refreshing || (billing.pending && billing.pending !== 'resume')" role="status">
        {{ t('mobileAccount.wait') }}
      </p>
      <p v-else-if="feedback" :role="billing.failed ? 'alert' : 'status'" :class="{ 'text-destructive-text': billing.failed }">
        {{ t(`huawei.${feedback}`) }}
      </p>
      <div v-if="recover || (showPlans && billing.browsing)" class="text-xs text-muted-foreground flex flex-wrap gap-x-1 items-center justify-center">
        {{ t('huawei.missing') }}
        <Button variant="link" size="sm" class="px-1" @click="billing.run('restore')">
          {{ t('huawei.restore') }}
        </Button>
      </div>
    </fieldset>
  </section>
</template>
