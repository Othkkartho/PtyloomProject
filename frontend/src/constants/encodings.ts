import type { AppLanguage } from '../types';

export interface EncodingOption {
  value: string;
  labelEn: string;
  labelKo: string;
}

export const DEFAULT_ENCODING = 'utf-8';

export const ENCODING_OPTIONS: EncodingOption[] = [
  { value: 'utf-8', labelEn: 'UTF-8', labelKo: 'UTF-8' },
  { value: 'euc-kr', labelEn: 'EUC-KR / CP949 (Korean)', labelKo: 'EUC-KR / CP949 (한국어)' },
  { value: 'shift_jis', labelEn: 'Shift_JIS (Japanese)', labelKo: 'Shift_JIS (일본어)' },
  { value: 'euc-jp', labelEn: 'EUC-JP (Japanese)', labelKo: 'EUC-JP (일본어)' },
  { value: 'gbk', labelEn: 'GBK / CP936 (Simplified Chinese)', labelKo: 'GBK / CP936 (중국어 간체)' },
  { value: 'gb18030', labelEn: 'GB18030 (Simplified Chinese)', labelKo: 'GB18030 (중국어 간체)' },
  { value: 'big5', labelEn: 'Big5 (Traditional Chinese)', labelKo: 'Big5 (중국어 번체)' },
  { value: 'windows-1252', labelEn: 'Windows-1252 / Latin-1 (Western)', labelKo: 'Windows-1252 / Latin-1 (서유럽)' },
  { value: 'iso-8859-2', labelEn: 'ISO-8859-2 (Central European)', labelKo: 'ISO-8859-2 (중앙유럽)' },
  { value: 'windows-1251', labelEn: 'Windows-1251 (Cyrillic)', labelKo: 'Windows-1251 (키릴)' },
  { value: 'koi8-r', labelEn: 'KOI8-R (Russian)', labelKo: 'KOI8-R (러시아어)' },
];

const LANGUAGE_DEFAULT_ENCODING: Record<AppLanguage, string> = {
  ko: 'euc-kr',
  en: 'windows-1252',
};

/** Splits encodings into the few shown up front and the rest behind a "More" toggle. */
export function splitEncodingOptions(
  lang: AppLanguage,
  currentValue?: string
): { primary: EncodingOption[]; more: EncodingOption[] } {
  const primaryValues = new Set([DEFAULT_ENCODING, LANGUAGE_DEFAULT_ENCODING[lang]]);
  if (currentValue) primaryValues.add(currentValue);
  const primary = [...primaryValues].map(
    (value) =>
      ENCODING_OPTIONS.find((opt) => opt.value === value) ?? {
        value,
        labelEn: value.toUpperCase(),
        labelKo: value.toUpperCase(),
      }
  );
  return {
    primary,
    more: ENCODING_OPTIONS.filter((opt) => !primaryValues.has(opt.value)),
  };
}

export function getEncodingLabel(option: EncodingOption, lang: AppLanguage): string {
  return lang === 'ko' ? option.labelKo : option.labelEn;
}
