<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import SettingsSection from "./SettingsSection.vue";
import PrivacyPinDialog from "../privacy/PrivacyPinDialog.vue";
import * as privacyService from "../../services/privacy.service";
import { getErrorMessage } from "../../services/api.service";
import { usePrivacy } from "../../composables/usePrivacy";
import { useSnackbar } from "../../composables/useSnackbar";
import type { PrivacySettings } from "../../types";

/**
 * «الخصوصية» (Super Admin): which business fields are hidden, grouped by
 * module, and how long «إظهار البيانات المحمية» lasts. Changes are edited
 * here and saved together after the PIN; saving ends every unlock, so the
 * new policy applies at once everywhere.
 */
const privacy = usePrivacy();
const { notifySuccess } = useSnackbar();

const settings = ref<PrivacySettings | null>(null);
const loadError = ref<string | null>(null);
const loading = ref(false);
/** Field id → hidden, as edited (saved only after the PIN). */
const draft = ref<Record<string, boolean>>({});
const minutes = ref(5);
const search = ref("");
const pinFor = ref<"save" | "reset" | null>(null);
const pinOpen = computed({
  get: () => pinFor.value !== null,
  set: (value: boolean) => {
    if (!value) pinFor.value = null;
  },
});

const fields = computed(
  () => settings.value?.modules.flatMap((module) => module.fields) ?? [],
);
const protectedCount = computed(
  () => fields.value.filter((field) => draft.value[field.id]).length,
);
const changes = computed(() =>
  fields.value.filter((field) => draft.value[field.id] !== field.protected),
);
const minutesChanged = computed(
  () =>
    settings.value !== null && minutes.value !== settings.value.unlock_minutes,
);
const dirty = computed(() => changes.value.length > 0 || minutesChanged.value);

const minuteOptions = computed(() => {
  const range = settings.value;
  const values = [1, 2, 5, 10, 15, 30, 60].filter(
    (value) =>
      !range ||
      (value >= range.min_unlock_minutes && value <= range.max_unlock_minutes),
  );
  return values.map((value) => ({
    title:
      value === 1 ? "دقيقة واحدة" : value === 2 ? "دقيقتان" : `${value} دقيقة`,
    value,
  }));
});

const visibleModules = computed(() => {
  const term = search.value.trim();
  return (settings.value?.modules ?? [])
    .map((module) => ({
      ...module,
      fields: term
        ? module.fields.filter(
            (field) =>
              field.label.includes(term) ||
              (field.description ?? "").includes(term) ||
              module.label.includes(term),
          )
        : module.fields,
    }))
    .filter((module) => module.fields.length > 0);
});

function moduleHidden(moduleId: string) {
  const module = settings.value?.modules.find((item) => item.id === moduleId);
  return module?.fields.filter((field) => draft.value[field.id]).length ?? 0;
}
function setModule(moduleId: string, hidden: boolean) {
  const module = settings.value?.modules.find((item) => item.id === moduleId);
  for (const field of module?.fields ?? []) draft.value[field.id] = hidden;
}
function discard() {
  draft.value = Object.fromEntries(
    fields.value.map((field) => [field.id, field.protected]),
  );
  minutes.value = settings.value?.unlock_minutes ?? 5;
}

async function load() {
  loading.value = true;
  loadError.value = null;
  try {
    settings.value = await privacyService.fetchPrivacySettings();
    discard();
  } catch (cause) {
    loadError.value = getErrorMessage(cause);
  } finally {
    loading.value = false;
  }
}

async function verify(pin: string) {
  if (pinFor.value === "reset") {
    await privacyService.resetPrivacySettings(pin);
    notifySuccess("أُعيدت إعدادات الخصوصية الافتراضية.");
  } else {
    await privacyService.savePrivacySettings({
      pin,
      fields: draft.value,
      unlock_minutes: minutes.value,
    });
    notifySuccess("حُفظت إعدادات الخصوصية، وطُبّقت فوراً.");
  }
  await load();
  // The policy changed: any unlock ended and the hidden list differs.
  await privacy.refresh();
}

const pinDescription = computed(() => {
  if (pinFor.value === "reset")
    return "تعود كل الحقول ومدة الإظهار إلى الإعدادات الافتراضية، وتُخفى البيانات المحمية فوراً في كل الجلسات. أدخل الرمز السري لحسابك للتأكيد.";
  const parts: string[] = [];
  const hide = changes.value.filter((field) => draft.value[field.id]).length;
  const show = changes.value.length - hide;
  if (hide) parts.push(`حماية ${hide} حقل`);
  if (show) parts.push(`إظهار ${show} حقل`);
  if (minutesChanged.value) parts.push(`مدة الإظهار ${minutes.value} دقيقة`);
  return `سيُحفظ: ${parts.join("، ")}. يُطبّق التغيير فوراً وتُقفل كل البيانات الظاهرة حالياً. أدخل الرمز السري لحسابك للتأكيد.`;
});

onMounted(load);
</script>

<template>
  <div class="privacy-settings">
    <SettingsSection
      title="البيانات المحمية الآن"
      description="الحقول المحمية تظهر ****** لكل المستخدمين، ومنهم مدير النظام، ولا يرسلها البرنامج إلى الشاشة أصلاً. مدير النظام وحده يستطيع إظهارها مؤقتاً بعد إدخال الرمز السري."
    >
      <template #actions>
        <v-btn
          v-if="privacy.unlocked.value"
          variant="tonal"
          prepend-icon="mdi-lock-outline"
          @click="privacy.lock()"
          >قفل البيانات المحمية</v-btn
        >
      </template>
      <div class="privacy-status">
        <v-chip
          label
          size="small"
          :color="privacy.unlocked.value ? 'warning' : undefined"
          variant="tonal"
          :prepend-icon="
            privacy.unlocked.value ? 'mdi-eye-outline' : 'mdi-eye-off-outline'
          "
          >{{ privacy.unlocked.value ? "ظاهرة لهذه الجلسة" : "مخفية" }}</v-chip
        >
        <span v-if="privacy.unlocked.value" class="settings-muted">
          تُخفى تلقائياً بعد
          <bdi class="privacy-status__time">{{
            `${Math.floor(privacy.remainingSeconds.value / 60)}:${String(privacy.remainingSeconds.value % 60).padStart(2, "0")}`
          }}</bdi>
        </span>
        <span v-else class="settings-muted"
          >استخدم زر العين في الشريط العلوي لإظهار البيانات المحمية.</span
        >
      </div>
    </SettingsSection>

    <SettingsSection
      title="مدة الإظهار"
      description="المدة التي تبقى فيها البيانات المحمية ظاهرة بعد التحقق، ثم تُخفى تلقائياً. تُخفى أيضاً عند تسجيل الخروج أو إعادة تشغيل البرنامج."
    >
      <v-select
        v-model="minutes"
        :items="minuteOptions"
        label="إخفاء تلقائي بعد"
        hide-details
        class="privacy-narrow"
        :disabled="!settings"
      />
    </SettingsSection>

    <SettingsSection
      title="الحقول المحمية"
      description="اختر لكل حقل هل يُحمى أم يظهر. التغييرات لا تُحفظ حتى تضغط «حفظ التغييرات» وتؤكد بالرمز السري."
    >
      <template #actions>
        <v-btn
          variant="text"
          prepend-icon="mdi-restore"
          :disabled="!settings"
          @click="pinFor = 'reset'"
          >استعادة الإعدادات الافتراضية</v-btn
        >
      </template>

      <v-alert
        v-if="loadError"
        type="error"
        variant="tonal"
        density="compact"
        class="mb-3"
      >
        تعذر تحميل إعدادات الخصوصية: {{ loadError }}
        <template #append>
          <v-btn variant="text" size="small" @click="load"
            >إعادة المحاولة</v-btn
          >
        </template>
      </v-alert>

      <template v-if="settings">
        <div class="privacy-toolbar">
          <v-text-field
            v-model="search"
            prepend-inner-icon="mdi-magnify"
            label="بحث عن حقل"
            clearable
            hide-details
            density="compact"
            class="privacy-search"
          />
          <span class="settings-muted">
            الحقول المحمية: <bdi>{{ protectedCount }}</bdi> · الحقول الظاهرة:
            <bdi>{{ fields.length - protectedCount }}</bdi>
          </span>
        </div>

        <p v-if="!visibleModules.length" class="settings-muted py-4">
          لا يوجد حقل يطابق البحث.
        </p>

        <section
          v-for="module in visibleModules"
          :key="module.id"
          class="privacy-module"
          :aria-label="module.label"
        >
          <header class="privacy-module__head">
            <h3 class="privacy-module__title">{{ module.label }}</h3>
            <span class="settings-muted"
              >محمي <bdi>{{ moduleHidden(module.id) }}</bdi> من
              <bdi>{{
                settings.modules.find((item) => item.id === module.id)?.fields
                  .length
              }}</bdi></span
            >
            <v-spacer />
            <v-btn
              size="small"
              variant="text"
              prepend-icon="mdi-eye-off-outline"
              @click="setModule(module.id, true)"
              >حماية الكل</v-btn
            >
            <v-btn
              size="small"
              variant="text"
              prepend-icon="mdi-eye-outline"
              @click="setModule(module.id, false)"
              >إظهار الكل</v-btn
            >
          </header>
          <ul class="privacy-fields">
            <li
              v-for="field in module.fields"
              :key="field.id"
              class="privacy-field"
            >
              <div class="privacy-field__text">
                <span class="privacy-field__label">{{ field.label }}</span>
                <span v-if="field.description" class="privacy-field__desc">{{
                  field.description
                }}</span>
              </div>
              <span
                v-if="draft[field.id] !== field.default_protected"
                class="privacy-field__custom"
                >غير الافتراضي</span
              >
              <v-chip
                size="small"
                label
                variant="tonal"
                :color="draft[field.id] ? 'primary' : undefined"
                :prepend-icon="
                  draft[field.id] ? 'mdi-eye-off-outline' : 'mdi-eye-outline'
                "
                class="privacy-field__state"
                >{{ draft[field.id] ? "محمي" : "ظاهر" }}</v-chip
              >
              <v-switch
                v-model="draft[field.id]"
                color="primary"
                density="compact"
                inset
                hide-details
                :aria-label="`حماية ${field.label}`"
              />
            </li>
          </ul>
        </section>
      </template>
      <v-progress-linear v-else-if="loading" indeterminate />

      <div v-if="settings" class="privacy-actions">
        <v-btn
          color="primary"
          variant="flat"
          prepend-icon="mdi-content-save-outline"
          :disabled="!dirty"
          @click="pinFor = 'save'"
          >حفظ التغييرات</v-btn
        >
        <v-btn variant="text" :disabled="!dirty" @click="discard"
          >تجاهل التغييرات</v-btn
        >
        <span v-if="dirty" class="settings-muted"
          >تغييرات غير محفوظة:
          <bdi>{{ changes.length + (minutesChanged ? 1 : 0) }}</bdi></span
        >
      </div>
    </SettingsSection>

    <PrivacyPinDialog
      v-model="pinOpen"
      :title="
        pinFor === 'reset'
          ? 'استعادة الإعدادات الافتراضية'
          : 'التحقق من كلمة المرور'
      "
      :description="pinDescription"
      :confirm-text="pinFor === 'reset' ? 'استعادة' : 'حفظ'"
      :verify="verify"
    />
  </div>
</template>

<style scoped>
.settings-muted {
  margin: 0;
  color: var(--dal-muted);
  font-size: calc(13px * var(--dal-font-scale));
}
.privacy-status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}
.privacy-status__time {
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}
.privacy-narrow {
  max-width: 320px;
}
.privacy-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  margin-bottom: 8px;
}
.privacy-search {
  flex: 0 1 320px;
}
.privacy-module {
  border-top: 1px solid var(--dal-stroke);
  padding-top: 8px;
  margin-top: 8px;
}
.privacy-module__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
}
.privacy-module__title {
  margin: 0;
  font-size: calc(14px * var(--dal-font-scale));
  font-weight: 700;
}
.privacy-fields {
  list-style: none;
  margin: 4px 0 0;
  padding: 0;
}
.privacy-field {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 44px;
  padding: 4px 0;
}
.privacy-field + .privacy-field {
  border-top: 1px dashed var(--dal-stroke);
}
.privacy-field__text {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
}
.privacy-field__label {
  font-weight: 600;
}
.privacy-field__desc {
  color: var(--dal-muted);
  font-size: calc(12px * var(--dal-font-scale));
}
.privacy-field__custom {
  color: var(--dal-muted);
  font-size: calc(12px * var(--dal-font-scale));
  white-space: nowrap;
}
.privacy-field__state {
  min-width: 52px;
  justify-content: center;
}
.privacy-field :deep(.v-switch) {
  flex: 0 0 auto;
}
.privacy-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding-top: 16px;
}
</style>
