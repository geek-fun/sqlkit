<script setup lang="ts">
import type { Connection } from './sql'
import { Eye, EyeOff } from 'lucide-vue-next'
import { computed, reactive, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formEvents } from './formEvents'
import { labels as m } from './messages'
import Sheet from './Sheet.vue'
import { engines, profileOf, useOperation, validate } from './sql'

const props = defineProps<{ initial: Connection, hidden: boolean }>()
const emit = defineEmits<{ connect: [connection: Connection], dismiss: [] }>()
const form = reactive({ ...props.initial })
const visible = ref(false)
const discard = ref(false)
const fileError = ref(false)
const reading = ref(false)
const tested = ref(false)
const submitted = ref(false)
const { run, busy, error, cancel } = useOperation()
const validation = computed(
  () =>
    validate(form) ?? (!form.username.trim()
      ? 'invalidAuth'
      : fileError.value ? 'invalid' : undefined),
)
const changed = computed(() => JSON.stringify(form) !== JSON.stringify(props.initial))
function back() {
  if (discard.value)
    discard.value = false
  else if (busy.value)
    cancel()
  else if (changed.value)
    discard.value = true
  else emit('dismiss')
}
defineExpose({ back })
watch(
  () => props.hidden,
  (value) => {
    if (value)
      cancel()
  },
)
watch(form, () => {
  tested.value = false
  error.value = undefined
})
async function chooseFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  reading.value = true
  form.ca = undefined
  fileError.value = false
  try {
    if (!file)
      return
    if (file.size > 262144)
      throw new Error()
    const ca = await file.text()
    if (!ca.includes('-----BEGIN CERTIFICATE-----') || ca.includes('PRIVATE KEY'))
      throw new Error()
    form.ca = ca
  }
  catch {
    fileError.value = true
  }
  finally {
    reading.value = false
  }
}
function submit(save: boolean) {
  submitted.value = true
  if (validation.value || busy.value || reading.value)
    return
  tested.value = false
  const target = {
    ...form,
    ...profileOf(form),
  }
  void run(target, { kind: 'probe' }, () => {
    if (save)
      emit('connect', target)
    else tested.value = true
  })
}
const events = formEvents(() => submit(true))
</script>

<template>
  <Sheet full class="connection-sheet" :title="engines[form.engine]" @dismiss="back">
    <form class="column fill" novalidate autocomplete="off" v-on="events">
      <fieldset class="scroll stack pad" :disabled="busy">
        <p class="hint">
          {{ m.start }}
        </p>
        <label>{{ $t('components.serverForm.labels.connectionName')
        }}<Input v-model="form.name" maxlength="100" :placeholder="form.host || engines[form.engine]" /></label>
        <label>{{ m.environment
        }}<select v-model="form.environment">
          <option v-for="env in ['dev', 'stage', 'prod'] as const" :key="env" :value="env">
            {{ m[env] }}
          </option>
        </select></label>
        <div class="line address">
          <label class="grow">{{ $t('components.serverForm.labels.host')
          }}<Input
            v-model.trim="form.host"
            autocapitalize="off"
            autocorrect="off"
            spellcheck="false"
            required
            maxlength="253"
            placeholder="db.example.com"
          /></label>
          <label class="port">{{ $t('components.serverForm.labels.port')
          }}<Input v-model.number="form.port" inputmode="numeric" type="number" required /></label>
        </div>
        <label>{{ $t('components.serverForm.labels.database')
        }}<Input
          v-model="form.database"
          autocapitalize="off"
          autocorrect="off"
          required
          maxlength="128"
        /></label>
        <label>{{ $t('components.serverForm.labels.username')
        }}<Input v-model="form.username" autocapitalize="off" autocorrect="off" required /></label>
        <div>
          <label for="secret">{{ $t('components.serverForm.labels.password') }}</label>
          <div class="line">
            <Input
              id="secret"
              v-model="form.password"
              :type="visible ? 'text' : 'password'"
              autocapitalize="off"
              autocomplete="off"
              autocorrect="off"
              spellcheck="false"
            />
            <Button
              type="button"
              variant="ghost"
              :aria-label="visible ? m.hide : m.show"
              @click="visible = !visible"
            >
              <EyeOff v-if="visible" /><Eye v-else />
            </Button>
          </div>
        </div>
        <details>
          <summary>{{ $t('components.serverForm.advancedTab') }}</summary>
          <div class="stack">
            <label>{{ m.duration
            }}<Input v-model.number="form.timeout" type="number" min="1" max="60" inputmode="numeric" /></label>
            <label>CA (.pem, .crt)<input
              type="file"
              accept=".pem,.crt"
              :disabled="reading"
              @change="chooseFile"
            ></label>
            <span v-if="fileError" role="alert">{{ m.invalid }}</span>
          </div>
        </details>
        <p class="hint">
          {{ m.session }}
        </p>
      </fieldset>
      <footer class="actions">
        <p v-if="submitted && validation" role="alert">
          {{ m[validation] }}
        </p>
        <p v-else-if="error" role="alert">
          {{ m[error] }}
        </p>
        <p v-else-if="tested" role="status" class="positive">
          {{ m.active }}
        </p>
        <p v-else-if="busy" role="status">
          {{ m.pending }}
        </p>
        <div class="line">
          <Button type="button" variant="ghost" @click="back">
            {{ $t('common.buttons.cancel') }}
          </Button>
          <Button type="button" variant="outline" :disabled="busy || reading" @click="submit(false)">
            {{ $t('common.buttons.test') }}
          </Button>
          <Button type="submit" class="grow" :disabled="busy || reading">
            {{ m.save }}
          </Button>
        </div>
      </footer>
    </form>
  </Sheet>
  <Sheet v-if="discard" :title="m.dirty" @dismiss="discard = false">
    <div class="line pad">
      <Button variant="outline" class="grow" @click="discard = false">
        {{ $t('common.buttons.cancel') }}
      </Button>
      <Button variant="destructive" class="grow" @click="emit('dismiss')">
        {{ $t('common.buttons.confirm') }}
      </Button>
    </div>
  </Sheet>
</template>
