<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { labels as m } from './messages'
</script>

<template>
  <div class="scroll">
    <div class="welcome">
      <h2>{{ $t('dataStudio.subtitle') }}</h2>
      <p class="hint">
        {{ m.studioUnavailable }}
      </p>
      <Button @click="$router.push('/queries')">
        {{ $t('pages.queries.title') }}
      </Button>
    </div>
  </div>
</template>
