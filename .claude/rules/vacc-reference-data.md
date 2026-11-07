---
paths:
  - "src/helper/reference-data*.ts"
  - "src/helper/polygonize.ts"
  - "src/commands/import-ukcp.ts"
  - "src/commands/import-topsky-altimetry.ts"
  - "src/commands/converter/cas.ts"
  - "src/definitions/reference-data.ts"
  - "src/definitions/{altimetry,cas,holds}.schema.json"
  - "test/{reference-data,import-ukcp,import-topsky-altimetry,cas}.test.ts"
---
# The vAcc's reference data: data/

`<packageEnvironment>/data/` holds the vAcc's holds and altimetry facts in our own format:
`holds.geojson` (`@schemas/data/holds.schema.json`, GeoJSON in WGS84, one Point per hold, AIXM 5.1
`HoldingPattern` names) and `altimetry.json` (`@schemas/data/altimetry.schema.json`: transition
level tables by QNH, airfields, TMAs, altimeter setting regions, transition altitude areas). Each
file and each `altimetry.json` section is optional. `src/helper/reference-data.ts`
(`readReferenceData`) checks each file against the vendored copies in `src/definitions/` (held
equal with `@schemas` by `test/reference-data.test.ts`) and the cross-references a schema cannot
express (ids and names unique, a named table or hold exists, a table adding to the transition
altitude only where one is written, band bounds rising, no airfield entry hidden behind an earlier
prefix); a file that fails stops `convert` before anything is overwritten, as `pathRules.json`
does. A hold whose lower limit is above its upper limit, and a minimum level rule over an airport
no entry works a level out for, are warned about in `neoradar-cli.log` and carried. Nothing of
`data/` goes in the package but `cas.json`'s product, below.

The two importers write `data/` once; the vAcc's copy is the master after that, so each refuses to
replace an existing file without `--overwrite`:

- `import-ukcp <env> --dependencies <dir> --api <dir>` (`src/commands/import-ukcp.ts`): the UK
  Controller Plugin's `holds.json`, `navaids.json` and `altimeter-setting-regions.json`, and from a
  checkout of its API the seed data in `database/schema/mysql-schema.dump` (airfields, TMAs, region
  members, which airfields' QNH sets each minimum stack level) with the API's rule as the table
  `uk`. Facts only: both are GPL-3 and no code is taken. A hold's id is its name slugged, its fix
  added where two names agree; levels are feet as the plugin holds them. What the format cannot
  carry is a finding in the log. `test/import-ukcp.test.ts` round-trips every fact of the real files
  when `NEORADAR_UKCP_DEPENDENCIES_DIR` and `NEORADAR_UKCP_API_DIR` name them, and skips otherwise.
- `import-topsky-altimetry <env>` (`src/commands/import-topsky-altimetry.ts`): `topsky/TopSkyAirspace.txt`'s
  `QNHTL` lines as tables of flight levels read by their airports (prefixes kept, file order, as
  TopSky takes the first matching line), and `TA_CIRCLE` and `TA_POLYGON` as `areas`. A QNH in inches
  times 100 is converted to hPa unrounded. The UK's own copy came from `import-ukcp`, not this.

Rollout for another vAcc: write `data/` by hand or run an importer, then `convert`. A vAcc with no
`data/` gets no `holds` or `altimetry` key and today's behaviour.

**`data/cas.json` is the one `data/` file that reaches the package.** The sector file draws its
controlled airspace as `[ARTCC HIGH]` and `[ARTCC LOW]` line segments with no class and no limits,
so `cas.json` (`@schemas/data/cas.schema.json`, vendored in `src/definitions/`, held equal by
`test/cas.test.ts`) gives them, copied by hand from the AIP with each entry naming its source: per
group name as the `.sct` writes it, one or more volumes with a class, a lower and an upper limit
(`FT` an altitude on QNH, `FL`, `SFC`, `UNL`) and, where the group draws several faces, a point
`at` inside the volume's face. `convert` (`src/commands/converter/cas.ts`) joins each group's
segments into the faces they enclose (`src/helper/polygonize.ts`: snapped at 1 m, cut where lines
cross or end on another, dangles dropped, a separate group of lines inside a face cut out of it as a
hole) and writes `package/datasets/cas.geojson` (`@schemas/datasets/cas.schema.json`, EPSG:3857), the
airspace the client's AIW watches. It refuses before anything is written a group the sector file
does not draw, a point in no face, two volumes in one face, several volumes without a point and a volume without a point in a group of several faces; a
face no volume claims, and slivers between near copies of one line (area over perimeter under 25 m),
are left out and named in `neoradar-cli.log`. The UK's file covers the London CTRs and CTAs the
sector file closes, the Solent CTA, the London TMA, Belfast and Brize Norton from the AIP of AIRAC
2026-10-29; where the sector file draws one face over two AIP parts of different limits (Stansted's
CTR with CTA 1 and 2, Luton CTA 5 with 6) or never closes the ring (Gatwick), the face is left out
rather than given wrong limits. Rollout for another vAcc: write `data/cas.json`, then `convert`; a
vAcc with none gets no `cas.geojson` and AIW keeps its zones or the online sectors.
