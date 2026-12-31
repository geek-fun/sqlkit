<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { LegalLinks } from '@/components/legal'
import { Button } from '@/components/ui/button'
import { useHuaweiBilling } from './huaweiBilling'

const billing = useHuaweiBilling()
const { t } = useI18n()
</script>

<template>
  <section class="pt-3 border-t gap-2 grid min-w-0" :aria-busy="!!billing.pending">
    <strong>GEEKFUN Data Studio Ultimate</strong>
    <p class="text-xs text-muted-foreground">
      {{ t('huawei.shared') }}
    </p>
    <fieldset :disabled="billing.accountBusy || !!billing.pending" class="gap-2 grid min-w-0">
      <Button v-if="!billing.hasSubscription && !billing.products.length" variant="outline" @click="billing.run('products')">
        {{ t('huawei.plans') }}
      </Button>
      <template v-else-if="!billing.hasSubscription">
        <p class="text-xs text-muted-foreground">
          {{ t('huawei.notice') }}
        </p>
        <LegalLinks />
        <Button v-for="item in billing.products" :key="item.sku" variant="outline" @click="billing.run('buy', item.sku)">
          {{ t(`huawei.${item.period}`, { price: item.price }) }}
        </Button>
      </template>
      <div class="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" @click="billing.run('restore')">
          {{ t('huawei.restore') }}
        </Button>
        <Button variant="ghost" size="sm" @click="billing.run('manage')">
          {{ t('plan.section.manage') }}
        </Button>
      </div>
    </fieldset>
    <p v-if="billing.pending" role="status">
      {{ t('mobileAccount.wait') }}
    </p>
    <p v-else-if="billing.message" :role="billing.failed ? 'alert' : 'status'" :class="{ 'text-destructive-text': billing.failed }">
      {{ t(`huawei.${billing.message}`) }}
    </p>
  </section>
</template>
