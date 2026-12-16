<script setup lang="ts">
import { computed, ref } from "vue";
import { usePrivacy } from "../../composables/usePrivacy";
import { useSnackbar } from "../../composables/useSnackbar";
import PrivacyPinDialog from "./PrivacyPinDialog.vue";

/**
 * In the command bar: for a Super Admin while fields are hidden,
 * «إظهار البيانات المحمية» (asks for the PIN); while they show, the time left
 * and «قفل البيانات المحمية». Others see nothing: they cannot reveal.
 */
const privacy = usePrivacy();
const { notifySuccess } = useSnackbar();
const pinOpen = ref(false);

const show = computed(
  () =>
    privacy.canManage.value &&
    (privacy.unlocked.value || privacy.hiddenFields.value.size > 0),
);
const remaining = computed(() => {
  const seconds = privacy.remainingSeconds.value;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
});
const minutes = computed(() => privacy.status.value?.unlock_minutes ?? 5);

async function unlock(pin: string) {
  await privacy.unlock(pin);
  notifySuccess(
    "تظهر البيانات المحمية الآن، وتُخفى تلقائياً بعد انتهاء المدة.",
  );
}
async function lock() {
  await privacy.lock();
  notifySuccess("أُخفيت البيانات المحمية.");
}
</script>

<template>
  <template v-if="show">
    <div v-if="privacy.unlocked.value" class="privacy-control" role="status">
      <v-icon icon="mdi-eye-outline" size="18" />
      <span class="privacy-control__label">البيانات المحمية ظاهرة</span>
      <bdi
        class="privacy-control__time"
        :aria-label="`الوقت المتبقي ${remaining}`"
        >{{ remaining }}</bdi
      >
      <v-btn
        size="small"
        variant="tonal"
        prepend-icon="mdi-lock-outline"
        @click="lock"
        >قفل البيانات المحمية</v-btn
      >
    </div>
    <v-btn
      v-else
      icon="mdi-eye-lock-outline"
      variant="text"
      aria-label="إظهار البيانات المحمية"
      title="إظهار البيانات المحمية"
      @click="pinOpen = true"
    />
    <PrivacyPinDialog
      v-model="pinOpen"
      title="إظهار البيانات المحمية"
      :description="`أدخل الرمز السري لحسابك. تظهر الحقول المحمية لهذه الجلسة مدة ${minutes} دقيقة ثم تُخفى تلقائياً.`"
      confirm-text="إظهار"
      :verify="unlock"
    />
  </template>
</template>

<style scoped>
.privacy-control {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 0 4px 0 8px;
  color: rgb(var(--v-theme-warning));
  white-space: nowrap;
}
.privacy-control__label {
  font-size: calc(13px * var(--dal-font-scale));
  font-weight: 600;
}
.privacy-control__time {
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  min-width: 3.5ch;
}
@media (max-width: 960px) {
  .privacy-control__label {
    display: none;
  }
}
</style>
