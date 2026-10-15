# CLAUDE.md

## The NeoRadar constellation

Six repos, developed together. Cross-repo references use `@id` tokens, never paths:
`@client` (C# radar client), `@server` (Go compute tier), `@hub` (JS management dashboard),
`@cli` (JS package and dataset build pipeline), `@schemas` (shared JSON Schemas), `@pluginsdk` (C#
plugin SDK, vendored into `@client` at `extern/NeoRadar.PluginSdk`). Data ids:
`@packages` (built packages), `@sectorsrc` (CLI source sector files), `@data` (runtime data root).

Resolve an id in this order: the `NEORADAR_<ID>_DIR` env var; then `neoradar.repos.local.json`
at this repo root (gitignored, per-machine); then an upward scan using the `defaultSubpaths` in
`neoradar.repos.json`. If an id does not resolve, say so and work from this repo alone. Never
guess a path. A sibling repo is normally ABSENT in CI, which is the expected case, not an error.

These pairs move in LOCKSTEP. A one-sided edit is a break, not a cleanup:
- `@server/internal/contract/` and `@client/src/NeoRadar.Core/ServerLink/Contract/`
- `@server/internal/contract/testdata/*.json` and `@client/tests/NeoRadar.Core.Tests/ServerLink/Vectors/*.json`
- `@server/internal/contract/vocabulary.json` and `@client/tests/NeoRadar.Core.Tests/ServerLink/vocabulary.json`
- `@server/internal/trajectory/testdata/copx-matcher-cases.json` and `@client/tests/NeoRadar.Core.Tests/FutureOwnership/Copx/copx-matcher-cases.json`

Stance: alpha. Do not write backwards-compatibility or fallback layers unless asked, especially
in ServerLink. Document any process change and how it rolls out to other sector files. The
infrastructure serves thousands of users, so handle failure paths and never swallow an error.
Never add `Co-Authored-By` or any AI attribution to a commit or PR.

This block is identical in all six repos. Editing one copy alone is a break.

---

Guidance for Claude Code when working in this repository.

## What this is

`neoradar-cli` is the package authoring tool for NeoRadar: it converts EuroScope sector
sources (SCT2/ESE, ASR profiles, TopSky data files, symbol PNGs) into the client's package
format, indexes GeoJSON features, zips packages for distribution, and builds the
server-only artifacts. Node/TypeScript (commonjs), commander-based; commands live in
`src/commands/`, shared helpers in `src/helper/`. Commands: `init`, `convert`,
`topsky-convert`, `index`, `distribute`, `migrate-labels`, `create-plugin-archives`,
`generate-symbols`, `build-airways`.

## The convert pipeline

`convert <packagePath>` (in `src/commands/convert.ts`) works on a package environment
directory: it finds SCT2 + ESE under `sector_files/`, parses them into GeoJSON datasets
plus the NSE `position`/`procedure` sections under `package/datasets/`, converts `ASRs/`
to STP profiles (unless `--skip-profiles`; an ASR's `PLUGIN:TopSky plugin:HideMapData` and
`ShowMapData` lines are the profile's `map.hideTags` and `map.showTags`, lowercased, and `ShowMaps` and
`HideMaps` item rows, a hidden map's with `show: "off"`, `test/asr.test.ts`), generates the symbol texture atlas from
`symbols/`, parses `atc-data`, runs the TopSky pipeline over `topsky/` when that folder exists,
runs the indexer (which adds a manifest layer for every new layer file), and finally emits
`server-dataset.json`. It is
override-heavy and asks for confirmation first; the confirmation text is the contract for
what it will and will not touch.

## ESE parsing: the `Only ...` blocks, DISPLAY, and the per-flight filters

`EseHelper` drops `SECTOR:Only ...` and `SECTORLINE:Only ...` blocks for non-GNG files
(`config.json`'s `sectorFileFromGNG`). Dropping the header is not enough: the block's own
`OWNER:` / `BORDER:` / `ARRAPT:` / `DEPAPT:` / `ACTIVE:` / `COORD:` lines still follow it in the
stream, and the handlers write straight onto `context.currentSector` / `currentSectorLine`. Both
skips used to `return` without moving those, so a skipped block's fields landed on the PREVIOUS
one. `handleOwner` assigns, so the owner chain was replaced outright; `handleCoord` pushes, so a
skipped sectorline's points would have extended the previous ring. Both now park the strays on a
scratch object that never reaches the result (`ese-only-sector-bleed.test.ts`).

That bug refiled 35 volumes of the UK file under the wrong sector, because
`atc-data-parser.ts` groups volumes by `owners[0]`. `LFAPP CTA-7 (DB-45)` sits immediately before
five `Only LL*` blocks and took `Only LLAPP`'s `OWNER:LLN:...`, so a Farnborough CTA volume was
published as Heathrow North Approach's and handed Farnborough's airspace to whoever held LLN.

**`DISPLAY` is edge-scoped, not sector-scoped.** A `DISPLAY:<A>:<B>:<C>` line sits inside a
`SECTORLINE` / `CIRCLE_SECTORLINE` block and belongs to that one edge: the manual highlights the
edge when the local controller covers sector `A` and sectors `B` and `C` have different owners.
`handleDisplay` pushes `{ownedVolume: A, compareVolumes: [B, C]}` onto
`context.currentSectorLine.displaySectorLines`, and `createBorderLines` emits it as
`borderLines[id].displaySectorLines` - the same field `DISPLAY_SECTORLINE` writes. A `DISPLAY` with
no enclosing sectorline, whether outside any block or under a skipped `Only ...` one, is logged and
dropped rather than attached elsewhere. **Volumes carry no display rules**; there is no
`Volume.displaySectorLines` and no `Sector.displaySectorLines`. Before this the rule was attached to
a SECTOR of the same NAME as the sectorline, which kept 373 of the UK file's 2869 rules, all at volume
level, and the client then drew every edge of that volume; the rebuilt UK package carries 2553 rules
on 833 of its 999 border lines. Rollout: every sector file must be re-converted before its border
lines carry the rules, and the client needs no change because it already reads them off the border
lines (`ese-display-edge-scope.test.ts`).

**`DEPAPT`/`ARRAPT`/`GUEST` are per-flight filters and are emitted PER VOLUME.** Each volume
carries `departureAirports`, `arrivalAirports` (the block's own lists, `[]` when absent) and
`guests` (`{position, departureAirport, arrivalAirport}`, a `*` parsed as `null`). The semantics
both consumers implement: a volume applies to a flight when both lists are empty, or its origin is
in `departureAirports`, or its destination is in `arrivalAirports`; a `GUEST` entry marks an
aircraft tracked by that position with matching airports as that position's traffic inside the
volume. 305 of the UK file's SECTOR blocks carry an airport filter and 518 lines carry a `GUEST`.
The sector-level union alone was lossy - 35 sectors mix filtered and unfiltered volumes, and a
consumer reading it could not tell which. LLN is the worked example: both its volumes carry
`ARRAPT:EGLL:EGWU`, so a 6000 ft EGJJ to EGLC crossing the estuary is out of scope for Heathrow
North however deep into `LLNTH_W` it flies. The sector-level
`activeAirports` / `departureAirports` / `arrivalAirports` unions stay as they are: they drive
airport ACTIVATION, not filtering. The EuroScope manual documents `DEPAPT`/`ARRAPT` only as airport
activation; the UK file and EuroScope's own behaviour are the authority here, not the manual's
wording. Rollout: re-convert every sector file; volumes in an older package carry none of the three
fields (`ese-flight-filters.test.ts`). Known blocker: the LFXX rebuild is skipped because its
`airways.db` sits inside `package/` and `convert` refuses the run (see Licensed databases below);
move the file out before re-converting.

**Placeholder sectors survive into the dataset.** A `SECTOR:<name>:0:0` block with no border (UK:
`London TC SW`, `London TC LAM`, 178 of 747 volumes) is a name the COPX `FROM`/`TO` columns refer
to, not airspace. It is emitted as a volume with `floor == ceiling`, which both consumers treat as
a placeholder that never wins containment, and `@server` import-vacc turns it into an alias of the
owning sector so those COPX rows resolve (UK COP resolution went from 17% to 100% on that alone).
Dropping zero-band volumes here would silently break coordination levels.

## The [RADAR] section becomes datasets/radars.json

`src/helper/radars.ts` (`RadarSectionParser`, driven from `EseHelper.handleLine`'s `RADAR` case)
reads EuroScope's `RADAR2:<name>:<lat>:<lon>:` plus three `range:antenna:cone` triples (primary,
secondary, Mode S; an empty range means that sensor is absent) and the `HOLE:<P floor>:<S floor>:<C
floor>` blocks whose `COORD` lines follow them: inside the polygon a sensor kind with a floor has no
coverage below it. `src/commands/converter/ese.ts` writes `package/datasets/radars.json` (schema
`@schemas/datasets/radars.schema.json`, vertices `[latitude, longitude]` degrees) only when the
section has at least one station. **The file's presence turns the client's coverage simulation on
for every controller loading the package**: out of every sensor's reach a target draws nothing.
Rollout: any sector file with a `[RADAR]` section gets it on its next `convert`; the UK file yields
49 stations and 29 holes, the first being no primary return below 500 ft over the whole country. A
file left behind by an ESE that has since lost the section is reported, not deleted
(`ese-radars.test.ts`).

## The TopSky pipeline: topsky/ becomes datasets

`src/commands/converter/topsky/` turns a vAcc's TopSky DATA files into package datasets. The spec
is `@client` `docs/roadmap/safety-nets-plan.md` § 9.4, and § 9.7 there says which client code
reads each output. Two entry points, one pipeline (`runTopSkyPipeline`): `topsky-convert
<packagePath> [--only maps,msaw,areas,stca,radars] [--timezone <IANA>]` runs it alone and touches
nothing else; `convert` runs it after the ESE step and BEFORE the indexer, and skips it quietly
when `topsky/` is absent, as it does for `ASRs/`.

`<packageEnvironment>/topsky/` holds verbatim copies of the vAcc's files (the UK's come from the
`TopSky_NERC` profile). **They are never edited here**: an error in one is warned about and
reported upstream, which is the whole rollout argument. Dispatch is by file NAME, case
insensitive (`KNOWN_FILES` in `index.ts`):

| File | Module | Writes |
|---|---|---|
| `TopSkyMaps.txt`, `TopSkyMapsLocal.txt` | `topsky-maps.ts` | `datasets/maps/<slug>.geojson` per map `FOLDER`, named as written (`Release/Delegation Lines` is `maps/release-delegation-lines`); `maps/auto` for the maps with an `ACTIVE` line and no `FOLDER`; every map of `TopSkyMapsLocal.txt` in `maps/local`, named `LMAPS` |
| `TopSkyMSAW.txt` | `topsky-msaw.ts` | `datasets/msaw.geojson` |
| `TopSkyAreas.txt` | `topsky-areas.ts` | `datasets/areas.geojson`, a map layer (`origin` kind `topsky-areas` and an `items` table ahead of the features): each area an item `area-<slug>` whose `showWhen` is the area active or pre-active, `["OR", [["has", "activeAreas", entry], ["has", "preActiveAreas", entry]]]`, and its `preActiveS` from `TIMES`, else the category's `CATEGORYDEF_TIMES`, else `Areas_PreActiveTime`, and its `display`: the look while active (type 1 to 5 `Active_Map_Type_N`, 1F to 5F over `Active_RD_Infill_Map` at 50%, T its `CATEGORYDEF`) and while pre-active (`Preactive_Map`, or the `CATEGORYDEF`'s pre-active fields), and what TopSky's reduced label shows (the `Areas_Label_*` settings with TopSky 2.6's defaults for the `Setup_COOPANS` in use, else the category's `CATEGORYDEF_LABEL`). The file carries the label font, `Active_Text_Map`, `Preactive_Text_Map` and `Areas_AUP_UserText`. An area writes no `lineStyle` of its own: the client's area display draws it, and the map layer keeps only its Map Edit row |
| `TopSkySTCA.txt` | `topsky-stca.ts` | `datasets/stca-runways.json`, only when the file exists |
| `TopSkyRadars.txt` | `topsky-radars.ts` | a `rawVideo` block on the matching station of `datasets/radars.json` |
| `TopSkySettings.txt`, `TopSkySettingsLocal.txt` | `topsky-settings.ts` | nothing of their own; the maps stage reads its colours from them, and the areas stage `HTTP_AUP_URL`, which `convert` writes into `server-dataset.json` (a plugin-relative path is warned about and dropped; `HTTP_Areas_Remote_URL` is not read, remote activation is not built) |
| `TopSkyAirspace.txt` | none | nothing; recognised and skipped |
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

**The maps stage writes every drawing** (M2 of `@client` `docs/roadmap/map-items-plan.md`):
`LINE`, `COORD`, `COORDLINE` and `COORDPOLY` (its edge as its own `lineStyle`, its fill pattern as
`fillStyle.opacity` or `.hatch`, `COLOR`'s third name as `fillStyle.backgroundColor`), `TEXT` and
`SYMBOL` as Points (`text`, `textStyle`, `symbol`), `SYMBOLDEF` with its `MOVETO`, `LINETO`,
`ARC`, `SETPIXEL`, `FILLARC` and `POLYGON` as a shape in the layer header's `symbols`
(`topsky-symbols.ts`), and the state they are drawn in: `STYLE` and `LINESTYLEDEF` as
`lineStyle.width` and `dashArray` (`topsky-map-styles.ts`; the built-in patterns are GDI's for a
one-pixel pen, Dot 3,3, Dash 18,6, DashDot 9,6,3,6, DashDotDot 9,3,3,3,3,3, Alternate 1,1, and are
NOT yet matched against a TopSky screenshot), `ZOOM` as `minPixelsPerNm` / `maxPixelsPerNm`,
`LAYER` as the item's `order`, `FONTSIZE`, `FONTSTYLE` and `TEXTALIGN` on `textStyle`
(`topsky-map-text.ts`). A position is any form the guide's "Coordinate formats" lists
(`topsky-position.ts`) or a name looked up in the sector-file datasets already written
(`topsky-names.ts`: fix, VOR, NDB, airport, `Airport/runway`; a name at several places warns and
takes the first). `FILTER_ASR` and its old spelling `ASRDATA` are the `tags` of every drawing after
them in the map, lowercased, until `FILTER_ASR_OFF`, `FILTERS_OFF`, `ASRDATA:*` (read as clearing, from
its one UK use; the guide does not define it) or the next `MAP`, and the layer header lists every
tag its drawings carry (`buildLayerFile`, `test/topsky-map-tags.test.ts`). `SCTFILEDATA` (and `SCTDATA`,
and `/MONO` with a warning that its colour is not carried) is the item's `includes`: the uuids of the
sector-file items it names, looked up by name in the item tables of the layers the ESE step wrote
(`topsky-includes.ts`; `FREETEXT\Group` is that label item, a type alone every item of its layer), a
name they do not hold warned of; a map that only includes is written. `SCTFILEPATH` is read and
ignored. The rest of a later step's keywords are counted in the run summary, and a keyword the guide does not define is warned about. Tests:
`test/topsky-map-*.test.ts`, `test/topsky-position.test.ts`. Three rules from before it
(`test/topsky-maps.test.ts`):

- **A map with no `FOLDER`** goes to the folder `AUTO` when it has an `ACTIVE` line, as TopSky
  files it; with neither it is refused with a warning naming it. Every `MAP` line starts from a
  clean map, so a folder never carries over from the map before.
- **A colour name resolves in three steps**: a `COLORDEF` in the maps file; a `Color_<Name>=r,g,b`
  line in the GENERAL part of `TopSkySettings.txt`, then `TopSkySettingsLocal.txt` (a line under a
  `[callsign]` or `{position}` section is warned about and not applied, because a build has no
  login); the plugin's own default from `topsky-plugin-colours.ts`, the `Setup_COOPANS=0` or `=1`
  column of `TopSky_Developer_Guide_Settings.xlsx` as the settings file says. Only the plugin
  colours the guide lists for a `COLOR` line take the last two steps. A name none of them knows
  writes NO `lineStyle` or `fillStyle` and warns; there is no white or black fallback. In
  `COLOR:Line:Fill:FillBg` an empty name leaves that colour as it was, and a fill not given at all
  is the line colour.
- **A `LINE` with a trailing `:`** is read.

**A map's `ACTIVE` and `AND_ACTIVE` lines are its item row's `showWhen`** (M4,
`topsky-show-when.ts`), a condition the client reads over the session row: each `ACTIVE` line is
one arm of an OR and the `AND_ACTIVE` lines under it are ANDed to it; `ACTIVE:1` is `[]`, always;
`ID` reads `myPosition` (one of mine, by `==` or `in`) and `onlinePositions` (every entry online
by `has`, none of the not-online ones under a `NOT`), `RWY` `arrivalRunways` and
`departureRunways`, a schedule is a `within` in UTC (a map whose every line is one schedule is
folded into `--timezone` as the areas are), and `AUP`, `AREA`, `CALLSIGN` and `MAP` are written
over `aupAreas`, `activeAreas`, `myCallsign` / `onlineCallsigns` and `shownItems`; the client
publishes the first two (M7) and not the other three yet (M8; its package check names them). A
name in a session list is one entry, each run of whitespace an underscore (`listEntry`). A list entry that is a regular
expression drops its line with a warning (names joined by `|` are alternatives and are read), an
`ID` the sector file's `[POSITIONS]` does not define is warned of and written, and a map none of
whose lines could be read is written `["unread", lines]`, which the client never shows and reports.
A map with no `ACTIVE` line has no `showWhen` and stays manual (`test/topsky-map-show-when.test.ts`).

**Every map layer file has a header ahead of its features** (`src/helper/layer-file.ts`, the one
writer; schema `@schemas/datasets/map-layer.schema.json`): `name`, `origin` (`kind` of
`sector-file`, `topsky-maps` or `authored`, the source `file`, TopSky's `//VERSION:` string) and
`items`, one `{uuid, name}` row per uuid the features carry. The client reads the header with a
streaming reader, so the order is the contract, and it refuses a package holding a file with uuids
and no table. A TopSky row is a map, named by its `MAP` line; its uuid is the map name and folder
slugged as a file name is (`getUUID`, `layerSlug`), so it holds only `a-z`, `0-9` and `-`, and two
maps that slug to one uuid are both refused with a warning naming them. A sector-file row is named by
`getFeatureName`, except a `[LABELS]` label (no section), which is named by its text without the
line's enclosing quotes, trimmed; a label's `value` becomes `text`, unquoted and untrimmed. Two folders that slug to one file name are both refused
with a warning naming them. `test/layer-file.test.ts`, `test/topsky-map-layers.test.ts`.

`test/topsky-uk-maps-characterisation.test.ts` freezes one row per feature the UK file produces
(`test/fixtures/topsky-uk-maps-characterisation.txt`, skipped without `@sectorsrc`). A change to
the maps converter moves only the rows it means to; regenerate with
`NEORADAR_UPDATE_TOPSKY_MAPS_GOLDEN=1` and list the moved rows in the commit. Rollout: a vAcc
keeps `TopSkySettings.txt` in `topsky/` beside its maps file, since the colours now come from it,
and re-runs `convert`.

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

**Rollout of the layer header (M1 of `@client` `docs/roadmap/map-items-plan.md`).** Every package
rebuilds: the client refuses one whose layer files carry uuids and no item table. Before the
first build with this version, delete by hand from the vAcc's `package/`: every old TopSky
output `datasets/<Folder>.geojson` (the UK's 13, `AUTO.geojson` included) and their manifest
rows, because the indexer keeps a row whose file has gone and the files are now under `maps/`.
A mapstyle `layerStyles` key on an old TopSky folder name is re-keyed to `maps/<slug>`. Tests: `test/topsky-*.test.ts`, the whole-folder one
(`topsky-uk-folder.test.ts`) skipped when the UK package is absent.

**Rollout of the drawings (M2).** A re-convert writes them; nothing is deleted by hand. Maps that
drew only text or symbols are now written, so new layer files appear (the UK's `maps/vrps` and
`maps/shortcuts`) and the indexer adds their manifest rows. A position written as a name needs the
sector-file datasets in `package/datasets/`, which `convert` writes first and `topsky-convert`
reads as they are. The client draws text, symbols, dash patterns, zoom limits and order from its
M2 build on; the layer schema is `@schemas/datasets/map-layer.schema.json`.

**Rollout for another vAcc:** copy its TopSky data files into `topsky/` and run `convert`. A vAcc
without TopSky gets none of these datasets, and the client's explainers say so (no MSAW, no APW).

## server-dataset.json (spec ruling P6)

`src/helper/server-dataset.ts` emits the raw-importer-inputs artifact the panel stages:
envelope `{format: "neoradar-server-dataset", formatVersion: 1, namespace,
packageVersion, generator, generatedAt, atcDataSha256, nseSha256, areaActivation, atcData, nse}` where
`areaActivation` is `{ aupUrl }` from `TopSkySettings.txt` `HTTP_AUP_URL` (`{}` without one; the server
polls it and relays the vAcc's airspace use plan to its sessions, and its upload refuses a URL that
is not absolute http or https) and
`nse` carries the six server sections (`position`, `procedure`, `vor`, `ndb`, `fix`,
`airport`; the navaid sections stripped from the packaged nse.json live on here). The
sha256 fields are computed over the pre-stringified section JSON and those exact bytes
are spliced verbatim into the artifact (no canonicalization drift between hash and
embed; the server verifies hash-over-embedded-bytes). It lands NEXT TO `package/` in
the package environment root, never inside `package/` or `datasets/`: server-only, must
not ship in the package.

## nse.json slim rule

The packaged nse.json carries only `position`. `src/helper/nse.ts` scrubs `RETIRED_SECTIONS`
(`vor`, `ndb`, `fix`, `airport`, `runway`, `procedure`, and `mapItemsIndex`, which the layer
headers replace)
on every write and the indexer on every run (`scrubRetiredNseSections`):
`updateNSE` merges into pre-existing nse.json files, so a re-convert of an old package
drops the retired sections too. The client's local route parser is gone; navaids reach
the server via server-dataset.json instead.

`procedure` is also no longer written into the packaged nse: `src/commands/converter/ese.ts`
deliberately skips it so the client receives procedures over the config channel and an
AIRAC turnover does not need a package release, and one an older build left is scrubbed with
the others. `eseProcessedData.procedure` still feeds `emitServerDataset`.

The ATC data has no such split: `writeAtcData` keeps `copx` in the packaged
`datasets/atc-data.json` (the client works out sector crossings itself and reads the COPX
rules), and `emitServerDataset` asserts the server dataset's `atcDataSha256` equals the hash of
that written file.

## Licensed databases are never packaged

`build-airways` compiles `airway.txt` + `isec.txt` into airways.db: Navigraph-derived,
licensed, server-only. Its default output is `<navDataPath>/server-artifacts/airways.db`,
deliberately outside any package. navdata.db is the same class of file.

`src/helper/publish/file-scanner.ts` is the guard, and it detects two ways: the filename
(`airways.db` / `navdata.db` plus their `-wal`/`-shm`/`-journal` sidecars, which hold live
database pages) and the SQLite header, so a renamed database is still caught.

Both `convert` and `distribute` call `assertNoLicensedArtifacts(<env>/package, ...)` before
doing any work and **refuse the run** (message + `process.exitCode = 1`) if the package folder
holds one. The `distribute` copy loop and `processAllFiles` still filter licensed files as a
second line of defence. Refusal, not a warning: the earlier warn-and-drop behaviour let two
locally built zips ship a 40 MB airways.db.

## The full pipeline: sector source to client package + server dataset

One `convert` run produces two independent outputs from the same parse. Nothing is
shared between them at runtime: the package is a public download, the dataset artifact
is an operator upload.

```
sector_files/*.sct2 + *.ese      ASRs/*.asr      symbols/*.png      atc-data source
        |                            |                 |                  |
        v                            v                 v                  v
  eseParser + sctParser        asr -> STP        atlas-generator     atc-data-parser
  (sector-file-tools)          profiles          (free-tex-packer)   (ESE sectors,
        |                            |                 |              positions, copx)
        |                            |                 |                  |
        +------------ package/datasets/*.geojson -------+                  |
        |            package/datasets/nse.json                             |
        |              (position only)                                     |
        |            package/datasets/atc-data.json  <---- with copx ------+
        |            package/profiles/*.stp, package/images/atlas          |
        |            package/manifest.json (layers)                        |
        |                                                                  |
        |                          indexer (adds a manifest layer per      |
        |                           new layer file, from its header)       |
        v                                                                  v
  neoradar-cli distribute                                    emitServerDataset ->
  -> dist/<pkg>.zip + files/ delta tree                      <envRoot>/server-dataset.json
  -> manifest.json (ProviderManifest, schemaVersion 1.0.0)    (envelope: format,
  -> uploadToS3 (S3 or Cloudflare R2) when --publish            formatVersion 1, namespace,
  -> purgeCloudflareCache                                       packageVersion, generator,
        |                                                       generatedAt, atcDataSha256,
        v                                                       nseSha256, atcData, nse
  NeoRadar desktop client                                       {position, procedure, vor,
  (PackageProviderSettings -> manifest.json -> zip/delta)        ndb, fix, airport})
                                                                       |
                                                                       v
                                                      neoradar-hub /<vacc>/datasets page
                                                      (checkDatasetArtifact pre-flight,
                                                       then POST via the /api/panel BFF)
                                                                       |
                                                                       v
                                              neoradar-server: stage -> diff -> publish
                                              (POST /v1/panel/{vacc}/datasets,
                                               GET  .../datasets/staged,
                                               POST .../versions, .../versions/rollback)
                                                                       |
                                                                       v
                                              connected clients over the ServerLink
                                              config channel (procedures, routes,
                                              squawk allocation, 4D prediction)
```

Licensed data never enters either output. `build-airways` writes airways.db to
`<navDataPath>/server-artifacts/`, outside any package; open-navdata.db is uploaded
straight to the server through the hub's `/admin/navdata` page. Both are excluded
defensively from `distribute` (see the section above), and the AIRAC / navdata versions
a vAcc is pinned to are hub-managed (`/admin/airac`, `/admin/navdata`,
`/{vacc}/airac`, `/{vacc}/navdata`), not CLI-managed.

### Where the schemas repo fits

The JSON Schemas at `@schemas` (`package/manifest.schema.json`,
`profile.schema.json`, `systems/{expressions,labels,lists,mapstyle,shapes,targets}.schema.json`)
describe the package and system files this CLI writes and the desktop client reads. Nothing
covers `datasets/atc-data.json` or `server-dataset.json`; the TypeScript types in
`src/definitions/package-atc-data.ts` are their only description.
**The CLI does not currently consume them.** `init-package` and the converters write
those files from hand-rolled TypeScript types in `src/definitions/`, and nothing
validates the result. `ajv` is a declared dependency but has no import anywhere in
`src/`, so it looks like the intended validator was never wired up. Treat the schemas as
editor tooling and documentation until someone closes that loop.

## Build / test

The repo is pnpm-managed (`packageManager: pnpm@10.0.0`). `npm run` also works for the
scripts, or invoke the tools directly:

```bash
pnpm build      # node scripts/get-version.js (regenerates src/version.json) + tsc
pnpm typecheck  # tsc -p tsconfig.test.json --noEmit (covers src/ and test/)
pnpm test       # tsc -p tsconfig.test.json && node --test "dist-test/test/*.test.js"
```

Direct equivalent when the scripts are unavailable: `./node_modules/.bin/tsc` (build) and
`./node_modules/.bin/tsc -p tsconfig.test.json && node --test "dist-test/test/*.test.js"`.
Tests are `node:test` files in `test/`, compiled to `dist-test/` first; the glob means a
new `test/*.test.ts` is picked up without editing package.json.

`dist/` is TRACKED in git; after changing `src/`, rebuild so `dist/` matches, and commit
both. CI enforces this (`.github/workflows/ci.yml`) with a `git diff --exit-code` over
`dist/`, excluding `dist/version.json` whose `buildTime` changes on every build.
