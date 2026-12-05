import { z } from "zod";
import { SITE_COUNTRIES } from "../countries";
import { LOCALES } from "../locales";

export const localeSchema = z.enum(LOCALES);
export const countrySlugSchema = z.enum(SITE_COUNTRIES);

export const langParamsSchema = z.object({ lang: localeSchema });

export const mapParamsSchema = z.object({
  lang: localeSchema,
  country: countrySlugSchema,
});
