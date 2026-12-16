import { MASK, isMasked } from "./privacy";

// منسّقات Intl تُنشأ مرة واحدة: إنشاء منسّق لكل خلية يكلّف أضعاف التنسيق
// نفسه (docs/OPERATIONS_DASHBOARD.md، "Formatters").
// بلا ثوانٍ: موعد متابعة أو تاريخ إضافة يُقرأ إلى الدقيقة، والثواني ضجيج في
// كل خلية وسطر. سجل التدقيق وحده يحتاجها (formatDateTimeSeconds).
const DATE_TIME = new Intl.DateTimeFormat("ar-IQ", {
  numberingSystem: "latn",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
});
const DATE_TIME_SECONDS = new Intl.DateTimeFormat("ar-IQ", {
  numberingSystem: "latn",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
});
const MONEY = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const NUMBERS = new Map<number, Intl.NumberFormat>();

/** تاريخ ووقت (إلى الدقيقة) بالعربية مع أرقام لاتينية، كما في بقية الواجهة. */
export function formatDateTime(value: string | number | Date) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : DATE_TIME.format(date);
}

/** التاريخ والوقت بالثواني: لسجل التدقيق، حيث تتوالى الأحداث في الدقيقة نفسها. */
export function formatDateTimeSeconds(value: string | number | Date) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : DATE_TIME_SECONDS.format(date);
}

const DATE = new Intl.DateTimeFormat("ar-IQ", {
  numberingSystem: "latn",
  year: "numeric",
  month: "numeric",
  day: "numeric",
});
/** تاريخ بلا وقت (انتهاء مستمسك مثلاً) بأرقام لاتينية. */
export function formatDate(value: string | number | Date) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : DATE.format(date);
}

export function toNumber(value: unknown) {
  // نتحمّل القيم المنسّقة بفواصل الآلاف (مثل "112,345,123") القادمة من حقول الإدخال.
  const raw = typeof value === "string" ? value.replace(/,/g, "") : value;
  const numericValue = Number(raw);
  return Number.isFinite(numericValue) ? numericValue : 0;
}

export function formatMoney(value: unknown) {
  // قيمة مخفية بإعدادات الخصوصية تُعرض كما هي، لا صفراً.
  if (isMasked(value)) return MASK;
  // en-US: أرقام لاتينية (latn) مع فواصل آلاف ASCII مثل 112,345,123.
  return MONEY.format(toNumber(value));
}

/**
 * مبلغ دقيق كما يرسله الخادم ("1450000.50") بفواصل آلاف لاتينية، دون أن يمر
 * برقم JavaScript، مع رمز العملة. الكسور تظهر إن لم تكن صفراً، وتظهر دائماً
 * للدولار.
 */
export function formatAmount(
  value: string | null | undefined,
  currency: "IQD" | "USD" = "IQD",
) {
  if (value === null || value === undefined || value === "") return "—";
  if (isMasked(value)) return MASK;
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value).trim());
  if (!match) return String(value);
  const whole = match[2].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = (match[3] ?? "").padEnd(2, "0");
  const decimals =
    currency === "USD" || fraction !== "00" ? `.${fraction}` : "";
  return `${match[1]}${whole}${decimals} ${currency === "USD" ? "$" : "د.ع"}`;
}

/** تنسيق عدد عام مع فواصل آلاف لاتينية، مع الحفاظ على الكسور إن وُجدت. */
export function formatNumber(value: unknown, maximumFractionDigits = 2) {
  if (isMasked(value)) return MASK;
  let formatter = NUMBERS.get(maximumFractionDigits);
  if (!formatter) {
    formatter = new Intl.NumberFormat("en-US", { maximumFractionDigits });
    NUMBERS.set(maximumFractionDigits, formatter);
  }
  return formatter.format(toNumber(value));
}

/** تاريخ قصير (يوم وشهر) بأرقام لاتينية، لقوائم المواعيد والطلبات. */
const SHORT_DATE = new Intl.DateTimeFormat("ar-IQ", {
  numberingSystem: "latn",
  day: "numeric",
  month: "short",
});
const SHORT_TIME = new Intl.DateTimeFormat("ar-IQ", {
  numberingSystem: "latn",
  hour: "numeric",
  minute: "2-digit",
});
export function formatShortDate(value: string | number | Date) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : SHORT_DATE.format(date);
}
export function formatTime(value: string | number | Date) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : SHORT_TIME.format(date);
}

/** الأيام الكاملة منذ value حتى الآن (0 لتاريخ اليوم أو المستقبل أو غير الصالح). */
export function daysSince(value: string | number | Date) {
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return 0;
  return Math.max(0, Math.floor((Date.now() - time) / 86_400_000));
}

/**
 * صيغة الجمع الصحيحة للأيام في العربية:
 * 0 → "اليوم"، 1 → "أمس"، 2 → "يومين"، 3-10 → "أيام"، 11+ → "يوماً".
 * بدونها تظهر عبارات مثل "منذ 45 يوم" وهي خاطئة نحوياً في كل الحالات.
 */
export function pluralizeDays(count: unknown): string {
  const days = Math.max(0, Math.trunc(toNumber(count)));
  if (days === 0) return "اليوم";
  if (days === 1) return "أمس";
  if (days === 2) return "منذ يومين";
  if (days <= 10) return `منذ ${days} أيام`;
  return `منذ ${days} يوماً`;
}

/**
 * عرض موحّد لرقم القطعة مع حرفها: "321 أ" أو "321" أو "".
 * يُستخدم في كل أماكن عرض العروض والتصدير لتجنّب تكرار المنطق.
 */
export function formatPlot(plotNumber: unknown, plotLetter?: unknown): string {
  if (isMasked(plotNumber) || isMasked(plotLetter)) return MASK;
  const number =
    plotNumber === null || plotNumber === undefined
      ? ""
      : String(plotNumber).trim();
  const letter =
    plotLetter === null || plotLetter === undefined
      ? ""
      : String(plotLetter).trim();
  if (!number) return "";
  return letter ? `${number} ${letter}` : number;
}

/** اليوم بتوقيت الجهاز، بصيغة حقول التاريخ (YYYY-MM-DD). */
export function todayIso(date = new Date()) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
