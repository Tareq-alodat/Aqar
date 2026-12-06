/**
 * Intelligence module — server entry (SPEC §28; docs/architecture/modules.md §1.12). Other modules and the
 * composition root import this module only from here.
 *
 * Owns `listing_indicator_snapshots` (written only by the `properties_indicator_snapshot` trigger, SPEC §28.7;
 * no service reads it yet). Milestones 12a, 12b and 12d add the reference deals, baselines, indicators and
 * heat-map data here, with their exports.
 */
export {};
