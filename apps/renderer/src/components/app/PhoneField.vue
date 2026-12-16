<script setup lang="ts">
import { computed, useAttrs } from "vue";
import { normalizeDigits } from "../../utils/digits";
import { isMasked } from "../../utils/privacy";

/**
 * رقم هاتف: type=tel فيتّجه LTR (قاعدة tel في styles.css) ولا تنقلب مجموعات
 * الأرقام، وتُحوَّل الأرقام العربية الهندية الملصقة أو المكتوبة إلى لاتينية.
 * يمرّر بقية الخصائص (label, rules, ...) إلى v-text-field.
 */
defineOptions({ inheritAttrs: false });
const model = defineModel<string | null>();
const attrs = useAttrs();
// A hidden number is saved back as it is (the API keeps the stored one), so
// it skips the format rules; typing over it replaces it.
const masked = computed(() => isMasked(model.value));

function onInput(value: string | null) {
  model.value = value === null ? null : normalizeDigits(value);
}
</script>

<template>
  <v-text-field
    v-bind="$attrs"
    :rules="masked ? [] : (attrs.rules as never)"
    :hint="
      masked ? 'مخفي. اكتب رقماً جديداً لاستبداله.' : (attrs.hint as never)
    "
    :model-value="model"
    type="tel"
    inputmode="tel"
    autocomplete="off"
    @update:model-value="onInput"
  />
</template>
