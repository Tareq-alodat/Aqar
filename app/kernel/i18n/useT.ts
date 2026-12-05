import { useMemo } from "react";
import { useRootData } from "../rootData";
import { DEFAULT_LOCALE, type Locale } from "~/kernel/shared/locales";
import { getT, type TFunction } from "./";

export function useLocale(): Locale {
  const data = useRootData();
  return data?.locale ?? DEFAULT_LOCALE;
}

export function useT(): TFunction {
  const locale = useLocale();
  return useMemo(() => getT(locale), [locale]);
}
