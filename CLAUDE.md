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
`topsky-convert`, `index`, `distribute`, `migrate-labels`, `convert-tags`, `create-plugin-archives`,
`generate-symbols`, `build-airways`, `import-ukcp`, `import-topsky-altimetry`.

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

## ESE parsing: the `Only ...` blocks, DISPLAY, and the DEPAPT, ARRAPT and GUEST lines

`EseHelper` keeps `SECTOR:Only ...` and `SECTORLINE:Only ...` blocks for non-GNG files
(`config.json`'s `sectorFileFromGNG`; a GNG file names real airspace that way and is parsed as
before). An `Only ...` block is a handle: the UK file's 140 carry only an `OWNER` list (one also an
`ALTOWNER`, which is not read), 0:0 and no `BORDER`, and 81 same-named sectorlines carry the circle
and the `DISPLAY` rules that name them. Each handle is a sector of its own (`Sector.handle`) and its
sectorline an edge of its own, so a block's `OWNER:` / `BORDER:` / `ARRAPT:` / `DEPAPT:` / `ACTIVE:` /
`COORD:` lines land on it and never on the block before. They used to land on the PREVIOUS one while
the block was skipped, because the handlers write straight onto `context.currentSector` /
`currentSectorLine`: `handleOwner` assigns, so the owner chain was replaced outright, and
`handleCoord` pushes, so the ring was extended (`ese-only-sector-bleed.test.ts`).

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
no enclosing sectorline is logged and dropped rather than attached elsewhere. **Volumes carry no display rules**; there is no
`Volume.displaySectorLines` and no `Sector.displaySectorLines`. Before this the rule was attached to
a SECTOR of the same NAME as the sectorline, which kept 373 of the UK file's 2869 rules, all at volume
level, and the client then drew every edge of that volume; the rebuilt UK package carries 2553 rules
on 833 of its 999 border lines. Rollout: every sector file must be re-converted before its border
lines carry the rules, and the client needs no change because it already reads them off the border
lines (`ese-display-edge-scope.test.ts`).

**`DEPAPT`/`ARRAPT`/`GUEST` are emitted PER VOLUME; only `GUEST` is per flight.** Each volume
carries `departureAirports`, `arrivalAirports` (the block's own lists, `[]` when absent) and
`guests` (`{position, departureAirport, arrivalAirport}`, a `*` parsed as `null`). The client reads
`guests` only: a `GUEST` entry marks an aircraft tracked by that position with matching airports as
that position's traffic inside the volume. `departureAirports` and `arrivalAirports` scope no flight
(the client picks a point's volume by `order` alone); the sector-level
`activeAirports` / `departureAirports` / `arrivalAirports` unions drive airport ACTIVATION, per sector,
as the EuroScope manual documents it. 305 of the UK file's SECTOR blocks carry an airport list and 518
lines carry a `GUEST`. Rollout: re-convert every sector file; volumes in an older package carry none of
the three fields (`ese-flight-filters.test.ts`). Known blocker: the LFXX rebuild is skipped because its
`airways.db` sits inside `package/` and `convert` refuses the run (see Licensed databases below);
move the file out before re-converting.

**Every volume carries its `SECTOR` line's `order` and its own `owners`.** `order` is the line's
0-based place among ALL `SECTOR` lines of the ESE, the `Only ...` handles counted, so it is
unique across the file; a volume's own place in the file is no longer lost to the grouping by first
owner. `owners` is that block's own `OWNER`
list in file order, head included (`["MCR"]` for `MCRAD_E`), not merged with any other block of the
same first owner. A sector carries NO `owners` of its own: the merged tail the converter once built
(`populateSectorOwners`) is deleted, and a consumer that needs one list per sector reads its volumes'
lists. Every other field stays as it was. Rollout: re-convert every sector file; volumes in an older
package carry neither `order` nor `owners`, and its sectors still carry the merged one
(`atc-data-volume-order-owners.test.ts`).

**Handles are volumes too, and merge nothing.** Each `Only ...` block is emitted as a border-less
volume (`definition: []`, floor and ceiling 0) of its first owner's group, with its `order` and its
own `owners`; the 140 of the UK file take it from 747 volumes to 887, and their sectorlines add 81
`borderLines` carrying 316 `DISPLAY` rules (the 280 rules on other edges that name a handle were
already emitted). A group is never created by a handle: it joins the group its first owner already
has, in `order`, and a first owner with no position is logged and dropped as for any sector. A
handle's owner tail is NOT merged into any position's `sectors` (`buildControllableSectorsMap`), and
it adds no airport to the unions, so
only the volumes, edges and rules are new. Handle sectorlines take their ids AFTER every named
one, in file order (UK 1689 to 1769), so no other sectorline id moves. Rollout: re-convert every
sector file (`atc-data-volume-order-owners.test.ts`).

**Placeholder sectors survive into the dataset.** A `SECTOR:<name>:0:0` block with no border (UK:
`London TC SW`, `London TC LAM`, 178 of the 747 volumes besides the 140 handles) is a name the COPX `FROM`/`TO` columns refer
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
nothing else but the sector-file item rows a map reaches into (M8 below); `convert` runs it after the ESE step and BEFORE the indexer, and skips it quietly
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
| `TopSkySTCA.txt` | `topsky-stca.ts` | `datasets/stca-runways.json`, only when the file exists |
| `TopSkyRadars.txt` | `topsky-radars.ts` | a `rawVideo` block on the matching station of `datasets/radars.json` |
| `TopSkySettings.txt`, `TopSkySettingsLocal.txt` | `topsky-settings.ts` | nothing of their own; the maps stage reads its colours from them, and the areas stage `HTTP_AUP_URL`, which `convert` writes into `server-dataset.json` (a plugin-relative path is warned about and dropped; `HTTP_Areas_Remote_URL` is not read, remote activation is not built) |
| `TopSkySymbols.txt` | none | nothing of its own; a map's `SYMBOL` naming one of TopSky's symbol types is drawn from it |
| `TopSkyAirspace.txt` | none | nothing in the pipeline; recognised and skipped. Its `QNHTL`, `TA_CIRCLE` and `TA_POLYGON` lines are imported once into `data/altimetry.json` by `import-topsky-altimetry` (below) |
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
`fillStyle.hatch`: `E0` to `E52` as written, a percentage below 100 as GDI+'s percent hatch of that number, which the guide says it is, and 100 as a solid fill; `COLOR`'s third name as `fillStyle.backgroundColor`), `TEXT` and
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
ignored. Every keyword the guide defines for a maps file is converted, the run summary counts
every line by keyword, and a keyword the guide does not define is warned about. Tests:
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
over `aupAreas`, `activeAreas`, `myCallsignEntry` / `onlineCallsigns` and `shownItems`; the client
publishes the first two (M7) and not the other three yet (M8; its package check names them). A
name in a session list is one entry, each run of whitespace an underscore (`listEntry`), and a
callsign also has each run of underscores made one (`callsignEntry`), as TopSky compares callsigns;
the client keeps `myCallsign` raw, which is why a callsign map reads `myCallsignEntry`. A list entry that is a regular
expression drops its line with a warning (names joined by `|` are alternatives and are read), an
`ID` the sector file's `[POSITIONS]` does not define is warned of and written, and a map none of
whose lines could be read is written `["unread", lines]`, which the client never shows and reports.
A map with no `ACTIVE` line has no `showWhen` and stays manual (`test/topsky-map-show-when.test.ts`).

**The zero-use grammar (M8).** None of it is in the UK file, so each keyword is pinned by small
hand-written cases from the guide (`test/topsky-map-filters`, `-hidden`, `-scope`,
`-special-folders`, `-override`, `-other-map-act`, `-coord-lines`, `-symbol-types`,
`topsky-coord-geometry` and `layer-file-conditions`).

- **`FILTER_ID` and `FILTER_CALLSIGN`** are the `showWhen` of every drawing after them in the map,
  their four lists read as `ACTIVE:ID`'s and `ACTIVE:CALLSIGN`'s (`filterConditionOf`). A filter
  replaces only its own kind, so with both set the drawing's `showWhen` is their AND; `FILTER_ID_OFF`
  and `FILTER_CALLSIGN_OFF` clear their own kind, `FILTERS_OFF` clears both with the ASR filter, a
  `MAP` starts with none, and a filter change ends the joined line run as a tag change does. A list
  that is a regular expression writes `["unread", line]` on the drawings under it.
- **`HIDDEN`** is item `listed: false`; a hidden map with no `ACTIVE` line is warned of and written.
  `GLOBAL`, `SCREEN-SPECIFIC`, `DEFAULT_GLOBAL` and `DEFAULT_SCREEN-SPECIFIC` write nothing, every
  NeoRadar item being per view, and one warning per file counts them.
- **Linking, once every map is built** (`topsky-map-links.ts`). A map in a special folder (`ARTCC
  HIGH`, `ARTCC`, `ARTCC LOW`, `GEO`, `SID`, `STAR`, `FREE TEXT`) is written `listed: false`, and the
  sector-file item of its name in `artccHigh`, `artcc`, `artccLow`, `geo`, `sid`, `star` or `label`
  gains its uuid in `includes`; none of that name is a warning. An automatic map in any of the ten
  folders the guide forbids one in (those seven, `AIRWAYS H`, `AIRWAYS L`, `REGIONS`) is a warning.
  `OVERRIDE_SCT_MAP:Folder[\Map]` writes `listed: false`: a Maps Window sector-file folder (the
  ten, `AIRWAYS H` the `highAirway` layer, `AIRWAYS L` `lowAirway`, `REGIONS` `region`, `FREE
  TEXT\SCT2` the sector file's own labels) names sector-file items by name, any other folder TopSky
  maps, `AUTO` and `LMAPS` included. The folder names are the guide's list of folders an automatic
  map may not sit in; the guide names no other. `OTHER_MAP_ACT:=` adds the other maps to this one's
  `includes`; `!` is carried only when this map is automatic, the other has no `ACTIVE` line and is
  judged after this one, as `showWhen: ["NOT", [["has", "shownItems", "<this uuid>"]]]`. Judged
  after is later in the same layer file, else a later layer in `package/manifest.json`'s
  `mapLayers` order with the layers it does not list appended in file name order, as the indexer
  adds them (`judgedOrder`); with no manifest the order of two layers is not known and `!` across
  them is a warning, as is every other case not carried. **The maps stage owns `includes` and
  `listed` on the sector-file items** (`topsky-sector-layers.ts`): it rewrites those layer files'
  item rows, clearing what an earlier run wrote, so a line taken out of the maps file takes its
  effect with it.
- **The eleven `COORD_*` lines** add vertices to the pending `COORDLINE` or `COORDPOLY`
  (`topsky-map-coords.ts`, geometry in `topsky-coord-geometry.ts` on a sphere where a nautical mile
  is a minute of arc). A radius in `KTS` is a rate one turn limited to 25 degrees of bank, a
  `COORD_HM` leg in `MIN` is flown at that groundspeed, `COORD_PBX` and `COORD_CR` take the crossing
  ahead of both points within a quarter of the globe and `COORD_FD` the first crossing ahead. **A
  bearing suffixed `M` is warned of and its line adds no vertex.** The sector file declares its
  magnetic variation in `[INFO]` (the eighth line; the UK's is `1.0`, and `sector-file-tools`
  truncates it with `parseInt`), but TopSky uses that value only at `System_MagModel_Type=0`; its
  default, and the UK's setting, is `2`, an interpolated IGRF or WMM table (`System_MagModel_Model`,
  `System_MagModel_Year`) the converter does not have. The areas file's `COORD` lines have their own
  reader, which these lines do not reach.
- **A `SYMBOL` naming one of TopSky's symbol types** (`PRIMARY` to `LEADER`, guide § 2.11) and no
  `SYMBOLDEF` is drawn from `topsky/TopSkySymbols.txt` when it defines the type (its `ELLIPSE` and
  `FILLRECT` read too), written into the layer's `symbols` under the type in capitals. The guide
  gives no default drawing, so a type the file does not define keeps its name and is warned of.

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
**A condition shared in one file is written once** (`shareConditions`): every `showWhen`, of an item
or a drawing, whose canonical JSON (object keys sorted) occurs two or more times in the file goes into
the header's `conditions`, after `tags` and before `items`, named `when-<uuid of the first item in
the table using it>`, and each use becomes `"$when-<uuid>"`; one used once stays inline. Further
shared conditions first used by the same item take `when-<uuid>-2`, `-3` and on, in the order the
file first meets them (item rows before drawings, file order); every item's own `when-<uuid>` is
given first and a suffix steps over a name another item's uuid gives. The UK file shares 83, 73 of them in `maps/extended-centrelines`.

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

**Rollout of M8.** A re-convert writes it; nothing is deleted by hand. The UK package changes only
in the shared conditions (its `ACTIVE:CALLSIGN`, filters, special folders, `OVERRIDE_SCT_MAP`,
`OTHER_MAP_ACT`, `COORD_*` and symbol types are all zero-use), and the client must read a
`"$name"` from the header's `conditions` before a package built so is released. A vAcc using
`OTHER_MAP_ACT:!` across folders builds with `package/manifest.json` present, or `!` is not carried.
`topsky-convert` alone now also rewrites the item rows of the sector-file layers a map reaches into,
which `convert`'s confirmation text names.

**Rollout for another vAcc:** copy its TopSky data files into `topsky/` and run `convert`. A vAcc
without TopSky gets none of these datasets, and the client's explainers say so (no MSAW, no APW).

## The vAcc's reference data: data/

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

## convert-tags: a EuroScope screen's tags become a labels.json airborne section

`convert-tags` (`src/commands/convert-tags.ts`, the parts in `src/commands/es-tags/`) converts the
tag family a EuroScope screen draws into the **airborne** section of a system's `labels.json`,
with its style variants, and writes a report and the answers it was given. It never writes into
a package: with `--into` it writes a copy of the given `labels.json`, read and left untouched.

**Inputs are the profile and the ASR a controller loads** (`inputs.ts`). `--profile` reads the
`.prf`'s `Settings` lines: `SettingsfileTAGS`, `SettingsfileSYMBOLOGY` and `Settingsfile` (the
General settings), each resolved from the profile's folder (`\..\..\Data\...`); an absent line or
a missing file is refused, except a missing symbology line, which converts no colours. `--asr`
gives the family from its `TAGFAMILY:` line; without it or `--family`, the profile's
`ASRFastKeys` (else `RecentFiles`) screens are offered grouped by family, and the choice is saved
under `screen|<profile name>`. `--tags`, `--family`, `--es-settings` and `--symbology` override one
input each. The report names every input and its source.

**Airborne only.** A `Tags.txt` cannot describe NeoRadar's ground section, so Ground S mode and
Ground no radar are always left out. Without `--into` the output is the airborne section alone,
checked against the schema's `section`; with `--into <labels.json>` it is a copy of that file in
which only the value of `airborne` is replaced by a text splice (`into.ts`), every other key's
text, the ground section included, kept byte for byte, and the whole checked against the schema.

**The file format is EuroScope 3.2.3.2's own writer** (0x511790, `tags-file.ts`):
`TAGTYPE:<slot>:<primary item index>:<its line>` and `TAGITEM:` id, free text, primary, separator
before, left function, right function, item plugin, minimum position, default visibility, left
function plugin, right function plugin, colouring. **A slot is a tag type and a tagging level by
CTagHierarchy's table** (0x50ece0, `SLOTS_BY_TYPE`): type 0 Primary only 3/8/9
(untagged/tagged/detailed), 1 Uncorrelated A+C 10/11/12, 2 Uncorrelated S 13/14/15, 3 Correlated
A+C 0/1/2, 4 Correlated S 4/16/17, 5 Flight plan track 5/18/19, 6 Ground S mode 6/20/21, 7 Ground
no radar 7/22/23. The tag drawer (0x438e20) shows every item at the detailed level and hides a
default-invisible one at the other two.

**The tables** (`src/definitions/es-tags/`, pinned by `test/es-tags-tables.test.ts`): EuroScope's
109 items and 46 functions; TopSky 2.5.0.0's 590 items and 129 functions, read statically from
`TopSky.dll` (names and ids only; the four UK TopSky profiles carry one file); the UK Controller
Plugin's ids from its source at a pinned commit; CCDS-R's two items; the client's 239 aircraft
catalog keys (compared with `@client`) and the labels schema (compared with `@schemas`).
`mapping.json` says what each item and function becomes: `exact` is written, `near` is asked
with its candidates first, anything absent is asked with candidates ranked by what it shows
(`rank.ts`, semantic tags, never string similarity).

**Tag types and tagging levels are a fixed rule, never asked** (`structure.ts`). Types 0 to 4
are EuroScope's decision tree in catalog keys (`correlationState`, `radarCoverage`,
`surveillanceCapability`); the flight plan track is left out. Untagged serves kUnconcerned,
kNotified, kIntruder and kConcerned, Tagged kAssumed, kIncomingTransfer and kOutgoingTransfer,
Detailed every state; the General settings' `m_AllowConcernedACTagDown:0` moves kNotified and
kConcerned to Tagged, `m_AllowCorrelatedTAGDown:0` tags every correlated flight,
`m_ShowDetailedOverUntagged:0` limits Detailed to the Tagged states, and
`m_AllowAssumedACTagDown` changes nothing. The defaults are the UK AC screen's values. An
unidentified track has no Tagged level. Default-hidden items are left out of Untagged and Tagged.

**Colours and backgrounds** (`symbology.ts`, `colours.ts`). A Datablock line is
`name:COLORREF:size:weight:style:align` (writer 0x50bae6), the colour decoded by sector-file-tools'
`Color`, as the SCT defines are. EuroScope's colour logic (0x480d30 and the drawer): an
unidentified track's items are non concerned; squawk 7700 makes every item emergency; then the
colouring field (2 even/odd, 9 arrival/departure, 3 to 8 user 1 to 6), the warning items'
information, the coordination items' coordination colour, else the attention colour (mode 0:
state 0 non concerned, 1 and 2 notified, 3 transfer to me, 4 redundant, 5 assumed). The draft
has style variants for an unidentified track, for 7700 and one per attention-state colour pair,
ending with a non concerned catch-all, and colours an item by guarded copies (`applyWhen` per
colour, each excluding 7700, and an uncoloured copy for the rest). **The leader line** (the
line from the target to the tag) is EuroScope's connector: the drawer ends by drawing it to the
centre of the primary item on every type and level, in 0x47ebe0's colour (emergency on 7700,
states 0 and 1 non concerned, 2 and 3 notified, 4 and 5 assumed, 6 and 7 redundant), so each
style variant carries `leaderLineColor` and none a `detailedLeaderLineColor`; the leader colour of
kNotified and kConcerned is asked (EuroScope splits them by time to entry). Not carried: the aim
at the primary item and no line while it is empty, the pen's width and style, the conflict
detection dimming. NeoRadar picks one style variant per aircraft, the first whose selectors
pass (`TagDefinitionResolver.ObtainStyleVariant`); a normal tag's background is its
`backgroundColor` at `backgroundColorOpacity`, none without one, and a hovered tag's is
`detailedBackgroundColor` else `backgroundColor`, at `detailedBackgroundColorOpacity` else
`backgroundColorOpacity` (`TagModule.ResolveBackground`). So `m_TransparentTagBackground:1`
writes no `backgroundColor`, `m_TransparentDetailedTagBackground:0` writes the symbology's
detailed background as `detailedBackgroundColor`, and `m_UseArrDepTagBgColor:1` adds arrival and
departure style variants (asked: EuroScope's condition is an active runway, not a catalog key).
NeoRadar has no per-item hover highlight, so the active item background is reported. Asked:
redundant, kIntruder, the coordination colours, differing even/odd colours, the arrival and
departure colours. The size, line weight, style and alignment are reported, not converted; the
other symbology sections are not read.

**Anything without an exact mapping is asked, never guessed**, and saved at once to the decisions
file (`decisions.ts`, `neoradar-es-tags-decisions` 1), keyed `item|<plugin>|<id>`,
`function|<plugin>|<id>`, `colour|<name>` and `screen|<profile>`, with the name it was asked
about. An older file's `tagType|`, `level|` or `option|` answer is ignored, with one note. With
`--yes` or no terminal an open question fails the run, and the questions are written with their
candidates.

The fixtures (`test/fixtures/es-tags/`) are made up; regenerate the golden outputs with
`NEORADAR_UPDATE_ES_TAGS_GOLDEN=1`. A vAcc's own EuroScope files are never committed.

**Rollout for another vAcc:** for each NeoRadar system, choose the profile its controllers load
and the screen (ASR) whose tags it should look like; run the command in a terminal with
`--profile`, `--asr` (or choose when asked) and `--into` the system's current `labels.json`,
answer, keep the decisions file with the package environment, and review the output and report.

## server-dataset.json (spec ruling P6)

`src/helper/server-dataset.ts` emits the raw-importer-inputs artifact the panel stages:
envelope `{format: "neoradar-server-dataset", formatVersion: 1, namespace,
packageVersion, generator, generatedAt, atcDataSha256, nseSha256, areaActivation, [pathRules], [holds], [altimetry], atcData, nse}` where
`holds` and `altimetry` are `data/holds.geojson` and `data/altimetry.json` (above) spliced as compact JSON without `$schema`,
each present only when its file is, and
`areaActivation` is `{ aupUrl }` from `TopSkySettings.txt` `HTTP_AUP_URL` (`{}` without one; the server
polls it and relays the vAcc's airspace use plan to its sessions, and its upload refuses a URL that
is not absolute http or https) and
`pathRules` (present only when the package environment root holds a `pathRules.json`, beside `config.json`: the
vAcc's override of the server's predicted-path values, `@schemas/datasets/path-rules.schema.json`, checked by
`src/helper/path-rules.ts` against a vendored copy in `src/definitions/`; `$schema` is dropped, the rest spliced as
compact JSON; a file that fails the schema, is not JSON or names another vAcc than the manifest namespace stops the
convert before anything is overwritten, and no file means no key, so the server keeps its defaults) and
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
`/{vacc}/airac`, `/{vacc}/navdata`), not CLI-managed. The CLI does not build open-navdata.db, but
`index-navdata <dbPath>` adds the two lookup indexes the client reads it through
(`airports.icao_code`, `runways.airport_ident`); run it on the file before the upload or the copy
in the client's data root. It is safe to run again.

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
