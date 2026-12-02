import { useCallback } from "react";
import { useSoundpadStore } from "@/stores/useSoundpadStore";
import { enUS } from "./locales/en-US";
import { ptBR } from "./locales/pt-BR";
import type {
  LocaleCode,
  LocaleDefinition,
  TranslationDictionary,
  TranslationKey,
} from "./types";

/**
 * Registry of supported locales.
 * To add a new language in the future:
 * 1. Create `src/i18n/locales/<locale>.ts` typed as `TranslationDictionary`
 * 2. Add its code to `LocaleCode` in `src/i18n/types.ts`
 * 3. Register it in `SUPPORTED_LOCALES` and `TRANSLATIONS` below.
 */
export const SUPPORTED_LOCALES: LocaleDefinition[] = [
  {
    code: "pt-BR",
    shortLabel: "PT",
    nativeName: "Português (BR)",
    englishName: "Portuguese (Brazil)",
  },
  {
    code: "en-US",
    shortLabel: "EN",
    nativeName: "English (US)",
    englishName: "English (US)",
  },
];

export const TRANSLATIONS: Record<LocaleCode, TranslationDictionary> = {
  "pt-BR": ptBR,
  "en-US": enUS,
};

export function resolveLocale(raw?: string | null): LocaleCode {
  if (!raw) return "pt-BR";
  const normalized = raw.trim().toLowerCase();
  if (normalized.startsWith("en")) return "en-US";
  if (normalized.startsWith("pt")) return "pt-BR";
  const exact = SUPPORTED_LOCALES.find(
    (l) => l.code.toLowerCase() === normalized
  );
  return exact ? exact.code : "pt-BR";
}

export function translate(
  locale: LocaleCode,
  key: TranslationKey,
  vars?: Record<string, string | number>
): string {
  const dict = TRANSLATIONS[locale] ?? TRANSLATIONS["pt-BR"];
  let text = dict[key] ?? TRANSLATIONS["pt-BR"][key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
  }
  return text;
}

export function useI18n() {
  const language = useSoundpadStore((s) => s.language);
  const locale = resolveLocale(language);

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) =>
      translate(locale, key, vars),
    [locale]
  );

  return {
    locale,
    t,
    supportedLocales: SUPPORTED_LOCALES,
  };
}

export type { LocaleCode, LocaleDefinition, TranslationDictionary, TranslationKey };
