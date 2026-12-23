<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{ register: boolean }>()
const emit = defineEmits<{ verified: [token: string], failed: [] }>()
const { t } = useI18n()
const frame = ref<HTMLIFrameElement>()
const origin = 'https://console.geekfun.club'
let channel: MessageChannel | undefined
const close = () => {
  channel?.port1.close()
  channel = undefined
}
let complete = false
let timeout: number
const finish = (token?: string) => {
  if (complete)
    return
  complete = true
  window.clearTimeout(timeout)
  close()
  if (token)
    emit('verified', token)
  else emit('failed')
}
timeout = window.setTimeout(finish, 60000)
const start = () => {
  if (complete)
    return
  close()
  const target = frame.value?.contentWindow
  if (!target)
    return finish()
  const active = new MessageChannel()
  channel = active
  active.port1.onmessage = ({ data }) => {
    if (channel !== active)
      return
    if (data?.status === 'verified' && typeof data.token === 'string' && data.token.trim() && data.token.length <= 2048)
      finish(data.token)
    else finish()
  }
  try {
    target.postMessage({
      action: props.register ? 'register' : 'login',
    }, origin, [active.port2])
  }
  catch { finish() }
}
onBeforeUnmount(() => {
  complete = true
  window.clearTimeout(timeout)
  close()
})
</script>

<template>
  <iframe
    ref="frame" :src="`${origin}/mobile-verification.html`" :title="t('mobileAccount.verify')"
    sandbox="allow-scripts allow-same-origin" referrerpolicy="no-referrer"
    class="border-0 h-20 w-full" @load="start" @error="finish()"
  />
</template>
