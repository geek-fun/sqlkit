<script setup lang="ts">
import { Button } from '@/components/ui/button'

defineProps<{ hasProfiles: boolean }>()
defineEmits<{ select: [] }>()
</script>

<template>
  <div class="scroll">
    <div class="welcome">
      <span class="mark i-lucide-database" />
      <Button @click="$emit('select')">
        {{ hasProfiles ? $t('pages.queries.selectConnection') : $t('common.buttons.createConnection') }}
      </Button>
    </div>
  </div>
</template>
