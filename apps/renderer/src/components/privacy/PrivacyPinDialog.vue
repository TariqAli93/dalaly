<script setup lang="ts">
import { nextTick, ref, watch } from "vue";
import { getErrorMessage } from "../../services/api.service";

/**
 * «التحقق من كلمة المرور»: the signed-in user's own PIN again, before
 * protected values show or the privacy settings change. The caller's
 * `verify` sends it to the API, which checks it (and throttles wrong ones);
 * the PIN is never kept after the dialog closes.
 */
const open = defineModel<boolean>({ required: true });
const props = defineProps<{
  title?: string;
  description: string;
  confirmText: string;
  verify: (pin: string) => Promise<void>;
}>();

const pin = ref("");
const error = ref<string | null>(null);
const busy = ref(false);
const field = ref<{ focus: () => void } | null>(null);

watch(open, async (value) => {
  pin.value = "";
  error.value = null;
  if (value) {
    await nextTick();
    field.value?.focus();
  }
});

async function submit() {
  if (!pin.value || busy.value) return;
  busy.value = true;
  error.value = null;
  try {
    await props.verify(pin.value);
    pin.value = "";
    open.value = false;
  } catch (cause) {
    error.value = getErrorMessage(cause);
    pin.value = "";
    field.value?.focus();
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <v-dialog v-model="open" width="420" :persistent="busy">
    <v-card>
      <v-card-title>{{ title ?? "التحقق من كلمة المرور" }}</v-card-title>
      <v-card-text>
        <p class="privacy-pin__desc">{{ description }}</p>
        <v-form @submit.prevent="submit">
          <v-text-field
            ref="field"
            v-model="pin"
            label="الرمز السري لحسابك"
            type="password"
            autocomplete="current-password"
            :error-messages="error ?? undefined"
            :disabled="busy"
            hide-details="auto"
          />
        </v-form>
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn
          color="primary"
          variant="flat"
          :loading="busy"
          :disabled="!pin"
          @click="submit"
          >{{ confirmText }}</v-btn
        >
        <v-btn variant="text" :disabled="busy" @click="open = false"
          >إلغاء</v-btn
        >
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.privacy-pin__desc {
  margin: 0 0 12px;
  color: var(--dal-muted);
  font-size: calc(13px * var(--dal-font-scale));
}
</style>
