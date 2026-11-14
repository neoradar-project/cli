---
paths:
  - "src/commands/converter/topsky/**"
  - "src/commands/converter/topsky-helper.ts"
  - "src/commands/convert-topsky.ts"
  - "src/commands/indexer.ts"
  - "test/topsky-*"
  - "test/indexer.test.ts"
---
# The TopSky pipeline: topsky/ becomes datasets

`src/commands/converter/topsky/` turns a vAcc's TopSky DATA files into package datasets. The spec
is `@client` `docs/roadmap/safety-nets-plan.md` § 9.4, and § 9.7 there says which client code
reads each output. Two entry points, one pipeline (`runTopSkyPipeline`): `topsky-convert
<packagePath> [--only maps,msaw,areas,radars] [--timezone <IANA>]` runs it alone and touches
nothing else but the sector-file item rows a map reaches into (see the zero-use grammar in `topsky-maps.md`); `convert` runs it after the ESE step and BEFORE the indexer, and skips it quietly
when `topsky/` is absent, as it does for `ASRs/`.

`<packageEnvironment>/topsky/` holds verbatim copies of the vAcc's files (the UK's come from the
`TopSky_NERC` profile). **They are never edited here**: an error in one is warned about and
reported upstream, which is the whole rollout argument. Dispatch is by file NAME, case
insensitive (`KNOWN_FILES` in `index.ts`):

| File | Module | Writes |
|---|---|---|
| `TopSkyMaps.txt`, `TopSkyMapsLocal.txt` | `topsky-maps.ts` | `datasets/maps/<slug>.geojson` per map `FOLDER`, named as written (`Release/Delegation Lines` is `maps/release-delegation-lines`); `maps/auto` for the maps with an `ACTIVE` line and no `FOLDER`; every map of `TopSkyMapsLocal.txt` in `maps/local`, named `LMAPS` |
| `TopSkyMSAW.txt` | `topsky-msaw.ts` | `datasets/msaw.geojson` |
| `TopSkyAreas.txt` | `topsky-areas.ts` | `datasets/areas.geojson`, a map layer (`origin` kind `topsky-areas` and an `items` table ahead of the features): each area an item `area-<slug>` whose `showWhen` is the area active or pre-active, `["OR", [["has", "activeAreas", entry], ["has", "preActiveAreas", entry]]]`, and its `preActiveS` from `TIMES`, else the category's `CATEGORYDEF_TIMES`, else `Areas_PreActiveTime`, and its `display`: the look while active (type 1 to 5 `Active_Map_Type_N`, 1F to 5F over `Active_RD_Infill_Map` in the 50 percent hatch, T its `CATEGORYDEF`, whose fill patterns are hatches as a map's are) and while pre-active (`Preactive_Map`, or the `CATEGORYDEF`'s pre-active fields), and what TopSky's reduced label shows (the `Areas_Label_*` settings with TopSky 2.6's defaults for the `Setup_COOPANS` in use, else the category's `CATEGORYDEF_LABEL`). The file carries the label font, `Active_Text_Map`, `Preactive_Text_Map` and `Areas_AUP_UserText`. An area writes no `lineStyle` of its own: the client's area display draws it, and the map layer keeps only its Map Edit row |
| `TopSkySTCA.txt` | none | nothing; recognised and skipped (`NOT_CONVERTED_FILES` in `index.ts`) with one warning, logged through `logTopSkyParsingWarning` at line 0 and counted, that the client does not read it: it generates the STCA approach regions from the runway ends `policy.json` `runwayMonitoring` resolves, `safetyNets.stca.finalApproach` turning on a corridor behind every monitored landing end with system-wide values and `.parallel` naming the runway pairs worked at the same time, and a no transgression zone is a `zones.geojson` zone carrying the tag its pair's `ntzZoneTag` names |
| `TopSkyRadars.txt` | `topsky-radars.ts` | a `rawVideo` block on the matching station of `datasets/radars.json` |
| `TopSkySettings.txt`, `TopSkySettingsLocal.txt` | `topsky-settings.ts` | nothing of their own; the maps stage reads its colours from them, and the areas stage `HTTP_AUP_URL`, which `convert` writes into `server-dataset.json` (a plugin-relative path is warned about and dropped; `HTTP_Areas_Remote_URL` is not read, remote activation is not built) |
| `TopSkySymbols.txt` | none | nothing of its own; a map's `SYMBOL` naming one of TopSky's symbol types is drawn from it |
| `TopSkyAirspace.txt` | none | nothing in the pipeline; recognised and skipped. Its `QNHTL`, `TA_CIRCLE` and `TA_POLYGON` lines are imported once into `data/altimetry.json` by `import-topsky-altimetry` (`vacc-reference-data.md`) |
| `TopSkyAreasManualAct.txt` | none | REFUSES the stage and sets exit code 1 |
| any other `.txt` | none | one warning naming it |

The shared modules: `topsky-lexer.ts` reads every file (a `//` comment only at line start or after
whitespace, so URLs survive; blocks grouped by header keyword; line numbers kept for warnings).
`topsky-coords.ts` reads sexagesimal AND decimal degrees and projects through `@turf/projection`;
`geoHelper.convertESEGeoCoordinatesToCartesian` reads sexagesimal only and returned null for 171
of the UK's MSAW polygons. `topsky-active.ts` is the `ACTIVE` rule grammar, shared with the
conditional map port when it comes. **The DST fold** turns a summer/winter pair of UTC schedules
into one local-time rule in `--timezone` (default: this machine's zone, so build UK packages on a
UK clock or pass `Europe/London`); it folds only a bucket of identical local times whose periods run
contiguously 0101 to 1231, and leaves the rest as UTC.

`topsky-radars.ts` MERGES rather than writes: a TopSky station matches a `radars.json` station by
name, then by location within 500 m; an unmatched one is ADDED with no coverage sensors and a
warning naming its coordinates. It therefore needs the ESE step's `radars.json` first, which is
why `convert` runs it after ESE. The UK run: 17 by name, 4 by location, 1 added (`RADAR:Belfast`
at `N059.39`, a digit out, for the vAcc to fix).

Every warning goes through `logTopSkyParsingWarning` (file, line number, line) into
`neoradar-cli.log`, and the run prints per-file counts. **Not built:** reporting a dataset whose
source file has since left `topsky/`; it stays in `datasets/` silently. **The indexer layers every
`datasets/*.geojson` and `datasets/maps/*.geojson`** (`src/commands/indexer.ts`,
`test/indexer.test.ts`): a file with no manifest row gets one, its `source` the path under
`datasets/` (`maps/rmas`) and its `name` the header's. It never edits or removes a row, and a file
the client would refuse is not listed and is warned about. So a full `convert` adds `msaw`,
`areas` and each map folder to `manifest.mapLayers`.

**Rollout of the layer header.** Every package
rebuilds: the client refuses one whose layer files carry uuids and no item table. Before the
first build with this version, delete by hand from the vAcc's `package/`: every old TopSky
output `datasets/<Folder>.geojson` (the UK's 13, `AUTO.geojson` included) and their manifest
rows, because the indexer keeps a row whose file has gone and the files are now under `maps/`.
A mapstyle `layerStyles` key on an old TopSky folder name is re-keyed to `maps/<slug>`. Tests: `test/topsky-*.test.ts`, the whole-folder one
(`topsky-uk-folder.test.ts`) skipped when the UK package is absent.

**Rollout of the drawings.** A re-convert writes them; nothing is deleted by hand. Maps that
drew only text or symbols are now written, so new layer files appear (the UK's `maps/vrps` and
`maps/shortcuts`) and the indexer adds their manifest rows. A position written as a name needs the
sector-file datasets in `package/datasets/`, which `convert` writes first and `topsky-convert`
reads as they are. The client draws text, symbols, dash patterns, zoom limits and order from
this version on; the layer schema is `@schemas/datasets/map-layer.schema.json`.

**Rollout of the zero-use grammar.** A re-convert writes it; nothing is deleted by hand. The UK package changes only
in the shared conditions (its `ACTIVE:CALLSIGN`, filters, special folders, `OVERRIDE_SCT_MAP`,
`OTHER_MAP_ACT`, `COORD_*` and symbol types are all zero-use), and the client must read a
`"$name"` from the header's `conditions` before a package built so is released. A vAcc using
`OTHER_MAP_ACT:!` across folders builds with `package/manifest.json` present, or `!` is not carried.
`topsky-convert` alone now also rewrites the item rows of the sector-file layers a map reaches into,
which `convert`'s confirmation text names.

**Rollout for another vAcc:** copy its TopSky data files into `topsky/` and run `convert`. A vAcc
without TopSky gets none of these datasets, and the client's explainers say so (no MSAW, no APW).
