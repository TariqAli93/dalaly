<script setup lang="ts">
import { computed, useAttrs } from "vue";
import { normalizeDigits } from "../../utils/digits";
import { MASK, isMasked } from "../../utils/privacy";

/**
 * حقل رقمي يعرض الأرقام بفواصل آلاف لاتينية (112,345,123) أثناء الكتابة،
 * بينما يُخزّن القيمة الخام (بدون فواصل) في الـ v-model.
 * يمرّر بقية الخصائص (label, rules, density, clearable...) إلى v-text-field.
 */
defineOptions({ inheritAttrs: false });

const model = defineModel<string | number | null>();
const props = withDefaults(defineProps<{ decimals?: boolean }>(), {
  decimals: true,
});

function group(raw: string): string {
  if (raw === "") return "";
  const [intPart, decPart] = raw.split(".");
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return decPart !== undefined ? `${grouped}.${decPart}` : grouped;
}

const attrs = useAttrs();
// A hidden amount is shown and saved back as the mask (the API keeps the
// stored one); typing over it replaces it, and its rules wait until then.
const masked = computed(() => isMasked(model.value));

const display = computed(() => {
  if (model.value === null || model.value === undefined || model.value === "") {
    return "";
  }
  if (masked.value) return MASK;
  let raw = String(model.value);
  if (!props.decimals) raw = raw.split(".")[0];
  return group(raw);
});

function onInput(value: string) {
  // الأرقام العربية الهندية تُحوَّل قبل التنظيف، وإلا حُذفت كأنها حروف.
  let cleaned = normalizeDigits(value ?? "").replace(/[^\d.]/g, "");
  if (!props.decimals) {
    cleaned = cleaned.replace(/\./g, "");
  } else {
    // فاصلة عشرية واحدة فقط
    const dot = cleaned.indexOf(".");
    if (dot !== -1) {
      cleaned =
        cleaned.slice(0, dot + 1) + cleaned.slice(dot + 1).replace(/\./g, "");
    }
  }
  model.value = cleaned;
}
</script>

<template>
  <v-text-field
    v-bind="$attrs"
    :rules="masked ? [] : (attrs.rules as never)"
    :hint="masked ? 'مخفي. اكتب قيمة جديدة لاستبدالها.' : (attrs.hint as never)"
    :model-value="display"
    inputmode="decimal"
    @update:model-value="onInput"
  />
</template>
