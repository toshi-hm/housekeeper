import i18n from "i18next";
import LanguageDetector from "i18next-browser-languagedetector";
import { initReactI18next } from "react-i18next";

import enAuth from "@/locales/en/auth.json";
import enCalendar from "@/locales/en/calendar.json";
import enChat from "@/locales/en/chat.json";
import enCommon from "@/locales/en/common.json";
import enItems from "@/locales/en/items.json";
import enMealPlan from "@/locales/en/mealPlan.json";
import enMenu from "@/locales/en/menu.json";
import enMfa from "@/locales/en/mfa.json";
import enNotifications from "@/locales/en/notifications.json";
import enReceiptScan from "@/locales/en/receiptScan.json";
import enRecipes from "@/locales/en/recipes.json";
import enSettings from "@/locales/en/settings.json";
import enShelfScan from "@/locales/en/shelfScan.json";
import enShopping from "@/locales/en/shopping.json";
import enStats from "@/locales/en/stats.json";
import jaAuth from "@/locales/ja/auth.json";
import jaCalendar from "@/locales/ja/calendar.json";
import jaChat from "@/locales/ja/chat.json";
import jaCommon from "@/locales/ja/common.json";
import jaItems from "@/locales/ja/items.json";
import jaMealPlan from "@/locales/ja/mealPlan.json";
import jaMenu from "@/locales/ja/menu.json";
import jaMfa from "@/locales/ja/mfa.json";
import jaNotifications from "@/locales/ja/notifications.json";
import jaReceiptScan from "@/locales/ja/receiptScan.json";
import jaRecipes from "@/locales/ja/recipes.json";
import jaSettings from "@/locales/ja/settings.json";
import jaShelfScan from "@/locales/ja/shelfScan.json";
import jaShopping from "@/locales/ja/shopping.json";
import jaStats from "@/locales/ja/stats.json";

// 読み上げの声や翻訳の提案が表示中の言語に合うよう、ページの言語をそろえる。
const syncDocumentLanguage = () => {
  if (typeof document !== "undefined" && i18n.resolvedLanguage)
    document.documentElement.lang = i18n.resolvedLanguage;
};
i18n.on("initialized", syncDocumentLanguage);
i18n.on("languageChanged", syncDocumentLanguage);

void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    fallbackLng: "ja",
    supportedLngs: ["ja", "en"],
    ns: [
      "common",
      "items",
      "auth",
      "settings",
      "shopping",
      "stats",
      "notifications",
      "calendar",
      "chat",
      "mfa",
      "recipes",
      "mealPlan",
      "menu",
      "receiptScan",
      "shelfScan",
    ],
    defaultNS: "common",
    interpolation: { escapeValue: false },
    resources: {
      ja: {
        common: jaCommon,
        items: jaItems,
        auth: jaAuth,
        settings: jaSettings,
        shopping: jaShopping,
        stats: jaStats,
        notifications: jaNotifications,
        calendar: jaCalendar,
        chat: jaChat,
        mfa: jaMfa,
        recipes: jaRecipes,
        mealPlan: jaMealPlan,
        menu: jaMenu,
        receiptScan: jaReceiptScan,
        shelfScan: jaShelfScan,
      },
      en: {
        common: enCommon,
        items: enItems,
        auth: enAuth,
        settings: enSettings,
        shopping: enShopping,
        stats: enStats,
        notifications: enNotifications,
        calendar: enCalendar,
        chat: enChat,
        mfa: enMfa,
        recipes: enRecipes,
        mealPlan: enMealPlan,
        menu: enMenu,
        receiptScan: enReceiptScan,
        shelfScan: enShelfScan,
      },
    },
  });

export default i18n;
