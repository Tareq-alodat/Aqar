/** Geo administration pages' server side (SPEC §2.2, §2.3, §9; milestone 7g). */
export { boundaryFeatures, boundaryOverview, GeoAdminError, getAddressSettings, updateAddressSettings } from "../../../server/modules/geo";
export { CountryAdminError, getTenureOptions, updateTenureOptions } from "../../../server/kernel";
import { env } from "../../../server/kernel";

/** The basemap style URLs (public by nature, like the map page's). */
export const mapStyleUrls = () => ({ dark: env.MAP_STYLE_URL_DARK, light: env.MAP_STYLE_URL_LIGHT });
