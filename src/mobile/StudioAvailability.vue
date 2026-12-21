<script setup lang="ts">
import { labels as m } from './messages'
</script>

<template>
  <div class="scroll">
    <div class="welcome">
      <h2>{{ $t('dataStudio.subtitle') }}</h2>
      <p class="hint">
        {{ m.studioUnavailable }}
      </p>
    </div>
  </div>
</template>
