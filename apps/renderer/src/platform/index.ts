/**
 * نقطة واحدة لاختيار المنصّة.
 *
 * الترتيب مقصود: وجود جسر Electron هو الفاصل. في نسخة سطح المكتب يوجد الجسر
 * دائماً فتُختار electron، ولا يغيّر وضع web-demo شيئاً هناك. في المتصفح لا
 * يوجد جسر فتُختار web. لذلك لا يدخل بديل الويب إلى بناء الإنتاج المكتبي
 * كسلوك فعّال حتى لو كان موجوداً في الحزمة.
 */
import { electronPlatform } from "./electron";
import { webPlatform } from "./web";
import type { PlatformAdapter } from "./types";
import { usePrivacy } from "../composables/usePrivacy";

const hasElectronBridge =
  typeof window !== "undefined" && Boolean(window.dalalyConfig);

const selected: PlatformAdapter = hasElectronBridge
  ? electronPlatform
  : webPlatform;

/**
 * Every PDF, printout and saved file goes through here, so one made while
 * protected values showed is reported once for the privacy audit (the API
 * records only those; while locked the renderer holds nothing but masks).
 */
export const platform: PlatformAdapter = {
  ...selected,
  async exportPdf(input) {
    const result = await selected.exportPdf(input);
    if (result.ok) usePrivacy().reportExport("pdf", input.suggestedName);
    return result;
  },
  async printHtml(input) {
    const result = await selected.printHtml(input);
    if (result.ok) usePrivacy().reportExport("print", input.suggestedName);
    return result;
  },
  async saveFile(input) {
    const result = await selected.saveFile(input);
    if (result.ok) usePrivacy().reportExport("file", input.suggestedName);
    return result;
  },
};

export type { PlatformAdapter } from "./types";
