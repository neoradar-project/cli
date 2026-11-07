---
paths:
  - "src/commands/converter/topsky/topsky-map*.ts"
  - "src/commands/converter/topsky/topsky-{active,coord-geometry,includes,names,position,show-when,symbols,sector-layers}.ts"
  - "src/helper/layer-file.ts"
  - "test/topsky-map*"
  - "test/topsky-position.test.ts"
  - "test/topsky-coord-geometry.test.ts"
  - "test/layer-file*.test.ts"
  - "test/fixtures/topsky-uk-maps-characterisation.txt"
---
# TopSky maps: drawings, conditions and the layer header

**The maps stage writes every drawing** (plan: `@client` `docs/roadmap/map-items-plan.md`):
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

**A map's `ACTIVE` and `AND_ACTIVE` lines are its item row's `showWhen`** (`topsky-show-when.ts`), a condition the client reads over the session row: each `ACTIVE` line is
one arm of an OR and the `AND_ACTIVE` lines under it are ANDed to it; `ACTIVE:1` is `[]`, always;
`ID` reads `myPosition` (one of mine, by `==` or `in`) and `onlinePositions` (every entry online
by `has`, none of the not-online ones under a `NOT`), `RWY` `arrivalRunways` and
`departureRunways`, a schedule is a `within` in UTC (a map whose every line is one schedule is
folded into `--timezone` as the areas are), and `AUP`, `AREA`, `CALLSIGN` and `MAP` are written
over `aupAreas`, `activeAreas`, `myCallsignEntry` / `onlineCallsigns` and `shownItems`. A
name in a session list is one entry, each run of whitespace an underscore (`listEntry`), and a
callsign also has each run of underscores made one (`callsignEntry`), as TopSky compares callsigns;
the client keeps `myCallsign` raw, which is why a callsign map reads `myCallsignEntry`. A list entry that is a regular
expression drops its line with a warning (names joined by `|` are alternatives and are read), an
`ID` the sector file's `[POSITIONS]` does not define is warned of and written, and a map none of
whose lines could be read is written `["unread", lines]`, which the client never shows and reports.
A map with no `ACTIVE` line has no `showWhen` and stays manual (`test/topsky-map-show-when.test.ts`).

**The zero-use grammar.** None of it is in the UK file, so each keyword is pinned by small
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
