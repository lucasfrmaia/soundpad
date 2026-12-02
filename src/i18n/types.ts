import type { ptBR } from "./locales/pt-BR";

export type LocaleCode = "pt-BR" | "en-US";

export type TranslationKey = keyof typeof ptBR;
export type TranslationDictionary = Record<TranslationKey, string>;

export interface LocaleDefinition {
  code: LocaleCode;
  shortLabel: string;
  nativeName: string;
  englishName: string;
}
