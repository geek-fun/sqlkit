<script setup lang="ts">
import { Button } from '@/components/ui/button'

defineEmits<{ select: [] }>()
</script>

<template>
  <div class="scroll">
    <div class="welcome">
      <span class="mark i-lucide-database" />
      <Button @click="$emit('select')">
        {{ $t('pages.queries.selectConnection') }}
      </Button>
    </div>
  </div>
</template>
