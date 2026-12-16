import { Check } from "lucide-react";
import { useState } from "react";
import { optionCardClasses, useT } from "~/kernel";
import { LISTING_TYPES, type ListingType, type RentPeriod } from "~/kernel/shared";
import { type PropertyType } from "~/modules/listings/propertyTypes";
import { groupOf, possibleRentPeriods, PROPERTY_GROUPS, typeConfig, typesInGroup, type PropertyGroup } from "~/modules/listings/propertyTypes";
import type { TypeStep } from "~/modules/listings/schemas/listingForm";

/** Static class names (Tailwind scans them): a group's types show while that group's radio is checked. */
const GROUP_CHOSEN_SHOWS: Record<PropertyGroup, string> = {
  residential: "[.aq-type-step:has([name=propertyGroup][value=residential]:checked)_&]:block",
  leisure: "[.aq-type-step:has([name=propertyGroup][value=leisure]:checked)_&]:block",
  commercial: "[.aq-type-step:has([name=propertyGroup][value=commercial]:checked)_&]:block",
  industrial: "[.aq-type-step:has([name=propertyGroup][value=industrial]:checked)_&]:block",
  land: "[.aq-type-step:has([name=propertyGroup][value=land]:checked)_&]:block",
};
const ANY_GROUP_CHOSEN_HIDES = "[.aq-type-step:has([name=propertyGroup]:checked)_&]:hidden";

/**
 * Step 1 (SPEC §7, §4.1): property group → type, listing type and rent period. The listing types
 * and rent periods offered follow the type (rooms are rent only; daily/weekly rent for chalets,
 * farms, hotel apartments and furnished apartments). Radio inputs with names, so the "new
 * listing" page works as a plain form; `onChange` lets the wizard autosave instead.
 */
export function TypeChoices({ value, onChange }: { value?: Partial<TypeStep>; onChange?: (v: TypeStep) => void }) {
  const t = useT();
  const [group, setGroup] = useState<PropertyGroup | undefined>(value?.propertyType ? groupOf(value.propertyType) : undefined);
  const [propertyType, setPropertyType] = useState<PropertyType | undefined>(value?.propertyType);
  const [listingType, setListingType] = useState<ListingType | undefined>(value?.listingType);
  const [rentPeriod, setRentPeriod] = useState<RentPeriod>(value?.rentPeriod ?? "monthly");

  // Before a type is chosen (and without JavaScript) every listing type is offered; the server checks the type's rules.
  const listingTypes = propertyType ? typeConfig(propertyType).listingTypes : LISTING_TYPES;
  const rentPeriods = propertyType ? possibleRentPeriods(propertyType) : [];

  const emit = (next: { propertyType?: PropertyType; listingType?: ListingType; rentPeriod?: RentPeriod }) => {
    const p = next.propertyType ?? propertyType;
    let l = next.listingType ?? listingType;
    let r = next.rentPeriod ?? rentPeriod;
    if (p) {
      // Keep the choices valid for the type: e.g. a room is rent only, and short-term rent needs a type that allows it.
      const types = typeConfig(p).listingTypes;
      if (l && !types.includes(l)) l = types.length === 1 ? types[0] : undefined;
      if (!possibleRentPeriods(p).includes(r)) r = "monthly";
      if (l !== listingType) setListingType(l);
      if (r !== rentPeriod) setRentPeriod(r);
    }
    if (p && l)
      onChange?.({
        propertyType: p,
        listingType: l,
        rentPeriod: l === "rent" ? r : null,
      });
  };

  const option = (checked: boolean) => optionCardClasses(checked);

  return (
    <div className="aq-type-step flex flex-col gap-6">
      <fieldset>
        <legend className="mb-2 font-semibold">{t("wizard.type.group")}</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {PROPERTY_GROUPS.map((g) => (
            <label key={g} className={option(group === g)}>
              {group === g && <Check aria-hidden="true" data-check className="size-4" strokeWidth={1.75} />}
              <input
                type="radio"
                name="propertyGroup"
                value={g}
                checked={group === g}
                onChange={() => {
                  setGroup(g);
                  // Land has one type: pick it at once.
                  const only = typesInGroup(g);
                  if (only.length === 1) {
                    setPropertyType(only[0]);
                    emit({ propertyType: only[0] });
                  } else if (propertyType && groupOf(propertyType) !== g) {
                    setPropertyType(undefined);
                  }
                }}
                className="sr-only"
              />
              {t(`propertyGroups.${g}`)}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-2 font-semibold">{t("wizard.type.propertyType")}</legend>
        {/* Only the chosen group's types (UX review 2026-12). Pure CSS on the checked group radio, so it also works as a
            plain form without JavaScript; before a group is chosen, a hint. */}
        <p className={`text-sm text-muted ${ANY_GROUP_CHOSEN_HIDES}`} data-type-hint>
          {t("wizard.type.chooseGroupFirst")}
        </p>
        {PROPERTY_GROUPS.map((g) => (
          <div key={g} data-type-group={g} className={`hidden ${GROUP_CHOSEN_SHOWS[g]}`}>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {typesInGroup(g).map((c) => (
                <label key={c} className={option(propertyType === c)}>
              {propertyType === c && <Check aria-hidden="true" data-check className="size-4" strokeWidth={1.75} />}
                  <input
                    type="radio"
                    name="propertyType"
                    value={c}
                    required
                    checked={propertyType === c}
                    onChange={() => {
                      setPropertyType(c);
                      setGroup(groupOf(c));
                      emit({ propertyType: c });
                    }}
                    className="sr-only"
                  />
                  {t(`propertyTypes.${c}`)}
                </label>
              ))}
            </div>
          </div>
        ))}
      </fieldset>

      {
        <fieldset>
          <legend className="mb-2 font-semibold">{t("wizard.type.listingType")}</legend>
          <div className="grid grid-cols-3 gap-2">
            {listingTypes.map((l) => (
              <label key={l} className={option(listingType === l)}>
              {listingType === l && <Check aria-hidden="true" data-check className="size-4" strokeWidth={1.75} />}
                <input
                  type="radio"
                  name="listingType"
                  value={l}
                  required
                  checked={listingType === l}
                  onChange={() => {
                    setListingType(l);
                    emit({ listingType: l });
                  }}
                  className="sr-only"
                />
                {t(`listing.types.${l}`)}
              </label>
            ))}
          </div>
        </fieldset>
      }

      {propertyType && listingType === "rent" && (
        <fieldset>
          <legend className="mb-2 font-semibold">{t("wizard.type.rentPeriod")}</legend>
          <div className="grid grid-cols-2 gap-2 sm:max-w-md sm:grid-cols-4">
            {rentPeriods.map((r) => (
              <label key={r} className={option(rentPeriod === r)}>
              {rentPeriod === r && <Check aria-hidden="true" data-check className="size-4" strokeWidth={1.75} />}
                <input
                  type="radio"
                  name="rentPeriod"
                  value={r}
                  checked={rentPeriod === r}
                  onChange={() => {
                    setRentPeriod(r);
                    emit({ rentPeriod: r });
                  }}
                  className="sr-only"
                />
                {t(`wizard.type.rentPeriods.${r}`)}
              </label>
            ))}
          </div>
          {typeConfig(propertyType).shortTermRent === "furnished" && <p className="mt-2 text-xs text-muted">{t("wizard.type.shortTermFurnished")}</p>}
        </fieldset>
      )}
    </div>
  );
}
