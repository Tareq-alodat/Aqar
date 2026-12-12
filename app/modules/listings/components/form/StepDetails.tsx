import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import { Chip, chipClasses, useT } from "~/kernel";
import { AMENITY_TAGS, FURNISHED_OPTIONS, type AmenityTag, type Furnished } from "~/kernel/shared";
import { toWesternDigits } from "~/kernel/shared";
import { APARTMENT_STYLES, hasField, LAND_ZONINGS, typeConfig, type ApartmentStyle, type DetailField, type LandZoning } from "~/modules/listings/propertyTypes";
import { hasAtMostDecimals, type DetailsStep, type DraftView } from "~/modules/listings/schemas/listingForm";
import type { FieldErrors } from "./api";
import { card, field, fieldClasses, selectField, textareaField } from "./types";

type NumKey = "price" | "areaSqm" | "landAreaSqm" | "bedrooms" | "bathrooms" | "floors" | "floorNumber" | "ageYears";
/** Decimal (not whole-number) inputs. */
const DECIMAL_KEYS: readonly NumKey[] = ["price", "areaSqm", "landAreaSqm"];
const BOOL_KEYS = ["parking", "garden", "pool", "elevator"] as const;

/** "1,250.5" / "١٢٥٠" → 1250.5; "" → null; anything else → NaN. */
export function parseNumber(raw: string): number | null {
  const s = toWesternDigits(raw)
    .replace(/[,\s٬]/g, "")
    .replace("٫", ".");
  if (!s) return null;
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : Number.NaN;
}

/**
 * Step 3 (SPEC §7): price, area, the fields the property type has (SPEC §4.1, from the type config:
 * zoning for land, style for apartments, land area for types on their own plot, rooms and floors
 * where they apply), amenities, titles and descriptions in Arabic and English (at least one language).
 */
export function StepDetails({
  draft,
  currency,
  decimals,
  errors,
  onSave,
  priceLocked = false,
  showPrice = true,
  showFurnished = true,
  onValidity,
}: {
  draft: DraftView;
  currency: string;
  decimals: number;
  errors: FieldErrors;
  onSave: (v: DetailsStep) => void;
  /** Staff on a published listing: the price changes only through a proposal the lister accepts (SPEC §9). */
  priceLocked?: boolean;
  /** The listing-intake wizard asks the price on its ownership & price step and furnishing on its finishes step (SPEC §7). */
  showPrice?: boolean;
  showFurnished?: boolean;
  /** Told whether a typed value is invalid (not saved), so the wizard does not move on past it. */
  onValidity?: (invalid: boolean) => void;
}) {
  const t = useT();
  const d = draft.details;
  const type = draft.propertyType;
  const has = (f: DetailField) => hasField(type, f);
  const [nums, setNums] = useState<Record<NumKey, string>>({
    price: d.price?.toString() ?? "",
    areaSqm: d.areaSqm?.toString() ?? "",
    landAreaSqm: d.landAreaSqm?.toString() ?? "",
    bedrooms: d.bedrooms?.toString() ?? "",
    bathrooms: d.bathrooms?.toString() ?? "",
    floors: d.floors?.toString() ?? "",
    floorNumber: d.floorNumber?.toString() ?? "",
    ageYears: d.ageYears?.toString() ?? "",
  });
  const [lang, setLang] = useState<"ar" | "en">("ar");
  const [text, setText] = useState({
    titleAr: d.titleAr ?? "",
    titleEn: d.titleEn ?? "",
    descriptionAr: d.descriptionAr ?? "",
    descriptionEn: d.descriptionEn ?? "",
  });

  const numError = (key: NumKey): string | null => {
    const v = parseNumber(nums[key]);
    if (v === null) return null;
    if (Number.isNaN(v) || v < (key === "floorNumber" ? -5 : 0)) return t("wizard.location.fieldErrors.invalid");
    if (key === "price" && !hasAtMostDecimals(v, decimals)) return t("wizard.details.priceDecimals", { decimals });
    if (!DECIMAL_KEYS.includes(key) && !Number.isInteger(v)) return t("wizard.location.fieldErrors.invalid");
    return null;
  };

  const invalid = (Object.keys(nums) as NumKey[]).some((k) => (k !== "price" || showPrice) && numError(k) !== null);
  useEffect(() => onValidity?.(invalid), [invalid, onValidity]);

  const setNum = (key: NumKey, raw: string) => {
    setNums((prev) => ({ ...prev, [key]: raw }));
    const v = parseNumber(raw);
    // Only valid values are saved; the error is shown until the value is fixed.
    if (v === null || (!Number.isNaN(v) && v >= (key === "floorNumber" ? -5 : 0))) {
      if (key === "price" && v !== null && !hasAtMostDecimals(v, decimals)) return;
      if (!DECIMAL_KEYS.includes(key) && v !== null && !Number.isInteger(v)) return;
      if ((key === "areaSqm" || key === "landAreaSqm") && v === 0) return;
      onSave({ [key]: v } as DetailsStep);
    }
  };

  const priceLabel =
    draft.listingType === "rent" && draft.rentPeriod
      ? t(`wizard.details.rentPrice.${draft.rentPeriod}`)
      : draft.listingType === "exchange"
        ? t("wizard.details.exchangePrice")
        : t("wizard.details.price");

  const numInput = (key: NumKey, label: string, hint?: string) => {
    const id = `details-${key}`;
    const err = numError(key) ?? (errors[key] ? t("wizard.details.priceDecimals", { decimals }) : null);
    return (
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <input
          id={id}
          dir="ltr"
          inputMode={DECIMAL_KEYS.includes(key) ? "decimal" : "numeric"}
          value={nums[key]}
          onChange={(e) => setNum(key, e.target.value)}
          aria-invalid={err ? true : undefined}
          aria-describedby={err ? `${id}-error` : hint ? `${id}-hint` : undefined}
          className={fieldClasses(Boolean(err), "text-start")}
        />
        {hint && !err && (
          <p id={`${id}-hint`} className="text-xs text-muted">
            {hint}
          </p>
        )}
        {err && (
          <p id={`${id}-error`} className="text-xs text-error-text">
            {err}
          </p>
        )}
      </div>
    );
  };

  const setTextField = (key: keyof typeof text, value: string) => {
    setText((prev) => ({ ...prev, [key]: value }));
    onSave({ [key]: value.trim() ? value : null } as DetailsStep);
  };
  const titleKey = lang === "ar" ? "titleAr" : "titleEn";
  const descKey = lang === "ar" ? "descriptionAr" : "descriptionEn";

  return (
    <div className="flex flex-col gap-5">
      <section className={card} aria-labelledby="details-price-heading">
        <h2 id="details-price-heading" className="mb-3 text-lg font-semibold">
          {t(showPrice ? "wizard.details.heading" : "wizard.details.headingNoPrice")}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {!showPrice ? null : priceLocked ? (
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium">{priceLabel}</span>
              <p dir="ltr" className="text-start font-semibold">
                {nums.price || "—"}
              </p>
              <p className="text-xs text-muted">{t("staffEdit.priceLocked")}</p>
            </div>
          ) : (
            numInput("price", priceLabel, t("wizard.details.priceHint", { currency, decimals }))
          )}
          {numInput("areaSqm", t(type === "land" ? "wizard.details.landArea" : "filters.area"))}
          {typeConfig(type).ownPlot && numInput("landAreaSqm", t("wizard.details.landArea"), t("wizard.details.landAreaHint"))}
          {type === "land" && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="details-landZoning" className="text-sm font-medium">
                {t("wizard.details.landZoning")}
              </label>
              <select
                id="details-landZoning"
                required
                defaultValue={d.landZoning ?? ""}
                onChange={(e) =>
                  onSave({
                    landZoning: (e.target.value || null) as LandZoning | null,
                  })
                }
                className={selectField}
              >
                <option value="">{t("wizard.details.notSet")}</option>
                {LAND_ZONINGS.map((z) => (
                  <option key={z} value={z}>
                    {t(`landZoning.${z}`)}
                  </option>
                ))}
              </select>
            </div>
          )}
          {type === "apartment" && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="details-apartmentStyle" className="text-sm font-medium">
                {t("wizard.details.apartmentStyle")}
              </label>
              <select
                id="details-apartmentStyle"
                defaultValue={d.apartmentStyle ?? ""}
                onChange={(e) =>
                  onSave({
                    apartmentStyle: (e.target.value || null) as ApartmentStyle | null,
                  })
                }
                className={selectField}
              >
                <option value="">{t("apartmentStyles.standard")}</option>
                {APARTMENT_STYLES.map((st) => (
                  <option key={st} value={st}>
                    {t(`apartmentStyles.${st}`)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </section>

      {typeConfig(type).fields.length > 0 && (
        <section className={card} aria-labelledby="details-features-heading">
          <h2 id="details-features-heading" className="mb-3 text-lg font-semibold">
            {t("wizard.details.features")}
          </h2>
          <div className="grid gap-4 sm:grid-cols-3">
            {has("bedrooms") && numInput("bedrooms", t("detail.features.bedrooms"))}
            {has("bathrooms") && numInput("bathrooms", t("detail.features.bathrooms"))}
            {has("floors") && numInput("floors", t("detail.features.floors"))}
            {has("floorNumber") && numInput("floorNumber", t("detail.features.floorNumber"))}
            {has("ageYears") && numInput("ageYears", t("detail.features.age"))}
            {showFurnished && has("furnished") && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="details-furnished" className="text-sm font-medium">
                  {t("detail.features.furnished")}
                </label>
                <select
                  id="details-furnished"
                  defaultValue={d.furnished ?? ""}
                  onChange={(e) =>
                    onSave({
                      furnished: (e.target.value || null) as Furnished | null,
                    })
                  }
                  className={selectField}
                >
                  <option value="">{t("wizard.details.notSet")}</option>
                  {FURNISHED_OPTIONS.map((f) => (
                    <option key={f} value={f}>
                      {t(`detail.furnished.${f}`)}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          <Amenities draft={draft} onSave={onSave} />
        </section>
      )}

      <section className={card} aria-labelledby="details-text-heading">
        <h2 id="details-text-heading" className="mb-1 text-lg font-semibold">
          {t("wizard.details.text")}
        </h2>
        <p className="mb-3 text-sm text-muted">{t("wizard.details.textHint")}</p>
        <div role="tablist" aria-label={t("wizard.details.text")} className="mb-3 flex gap-2">
          {(["ar", "en"] as const).map((l) => (
            <Chip key={l} role="tab" selected={lang === l} aria-selected={lang === l} aria-pressed={undefined} onClick={() => setLang(l)} lang={l}>
              {t(`wizard.details.languages.${l}`)}
            </Chip>
          ))}
        </div>
        <div role="tabpanel" className="flex flex-col gap-4" lang={lang} dir={lang === "ar" ? "rtl" : "ltr"}>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`details-${titleKey}`} className="text-sm font-medium">
              {t("wizard.details.title")}
            </label>
            <input
              id={`details-${titleKey}`}
              key={titleKey}
              value={text[titleKey]}
              maxLength={120}
              onChange={(e) => setTextField(titleKey, e.target.value)}
              className={field}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`details-${descKey}`} className="text-sm font-medium">
              {t("wizard.details.description")}
            </label>
            <textarea
              id={`details-${descKey}`}
              key={descKey}
              value={text[descKey]}
              maxLength={5000}
              rows={6}
              onChange={(e) => setTextField(descKey, e.target.value)}
              className={textareaField}
            />
          </div>
        </div>
      </section>
    </div>
  );
}

/** A checkbox chip: the label is the chip; the focus ring shows on the label when the hidden checkbox has focus. */
const CHIP_LABEL = "cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring";

function Amenities({ draft, onSave }: { draft: DraftView; onSave: (v: DetailsStep) => void }) {
  const t = useT();
  const [bools, setBools] = useState({
    parking: draft.details.parking,
    garden: draft.details.garden,
    pool: draft.details.pool,
    elevator: draft.details.elevator,
  });
  const [tags, setTags] = useState<AmenityTag[]>(draft.details.amenities);
  return (
    <fieldset className="mt-5">
      <legend className="mb-2 text-sm font-medium">{t("wizard.details.amenities")}</legend>
      <div className="flex flex-wrap gap-2">
        {BOOL_KEYS.filter((k) => hasField(draft.propertyType, k)).map((k) => (
          <label key={k} className={chipClasses(bools[k], CHIP_LABEL)}>
            {bools[k] && <Check aria-hidden="true" data-check className="size-4" strokeWidth={1.75} />}
            <input
              id={`details-feature-${k}`}
              name={k}
              type="checkbox"
              className="sr-only"
              checked={bools[k]}
              onChange={(e) => {
                setBools((b) => ({ ...b, [k]: e.target.checked }));
                onSave({ [k]: e.target.checked });
              }}
            />
            {t(`filters.amen.${k}`)}
          </label>
        ))}
        {(hasField(draft.propertyType, "amenities") ? AMENITY_TAGS : []).map((tag) => {
          const on = tags.includes(tag);
          return (
            <label key={tag} className={chipClasses(on, CHIP_LABEL)}>
              {on && <Check aria-hidden="true" data-check className="size-4" strokeWidth={1.75} />}
              <input
                id={`details-amenity-${tag}`}
                name="amenities"
                value={tag}
                type="checkbox"
                className="sr-only"
                checked={on}
                onChange={(e) => {
                  const next = e.target.checked ? [...tags, tag] : tags.filter((x) => x !== tag);
                  setTags(next);
                  onSave({ amenities: next });
                }}
              />
              {t(`listing.amenityTags.${tag}`)}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
