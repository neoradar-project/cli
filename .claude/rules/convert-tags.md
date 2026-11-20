---
paths:
  - "src/commands/convert-tags.ts"
  - "src/commands/es-tags/**"
  - "src/definitions/es-tags/**"
  - "test/es-tags-*.test.ts"
  - "test/fixtures/es-tags/**"
---
# convert-tags: a EuroScope screen's tags become a labels.json airborne section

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
Plugin's ids from its source at a pinned commit; CCDS-R's two items; the client's 250 aircraft
catalogue keys (compared with `@client`) and the labels schema (compared with `@schemas`).
**Both copies are refreshed by `pnpm sync-vendored`** (`src/dev/sync-vendored.ts`): it rewrites
`neoradar-catalog.json` from the client's `ExpressionVariableInfo` rows (key, title, description,
group and type, resolving their C# constants) and copies every vendored schema from `@schemas`;
`--check` writes nothing and exits 1 on a difference. A new catalogue key or click action can
reorder candidates, so after a sync run the suite and give a new click action a `mapping.json`
`actions` row. The drift tests use the same reader, so they and the sync cannot disagree.
`mapping.json` says what each item and function becomes: `exact` is written, `near` is asked
with its candidates first, anything absent is asked with candidates ranked by what it shows
(`rank.ts`, semantic tags, never string similarity).

**Tag types and tagging levels are a fixed rule, never asked** (`structure.ts`). Types 0 to 4
are EuroScope's decision tree in catalogue keys (`correlationState`, `radarCoverage`,
`surveillanceCapability`); the flight plan track is left out. Untagged serves kUnconcerned,
kNotified, kIntruder, kConcerned and kRedundant, Tagged kAssumed, kIncomingTransfer and kOutgoingTransfer,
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
departure style variants (asked: EuroScope's condition is an active runway, not a catalogue key).
NeoRadar has no per-item hover highlight, so the active item background is reported. kRedundant,
the state of a flight handed off and accepted, always takes the redundant colour for its text and leader
line (no question; no style variant when the symbology has none). Asked:
redundant (for kOutgoingTransfer), kIntruder, the coordination colours, differing even/odd colours, the arrival and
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
