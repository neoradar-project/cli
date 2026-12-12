# CLAUDE.md

<!-- shared:constellation -->
## The NeoRadar constellation

Six repos, developed together. Cross-repo references use `@id` tokens, never paths: `@client` (C# radar
client), `@server` (Go compute tier), `@hub` (JS management dashboard), `@cli` (JS package and dataset
build pipeline), `@schemas` (shared JSON Schemas), `@pluginsdk` (C# plugin SDK, vendored into `@client` at
`extern/NeoRadar.PluginSdk`). Data: `@packages` (built packages), `@sectorsrc` (CLI source sector files),
`@data` (runtime data root). An id resolves through the `NEORADAR_<ID>_DIR` env var, then
`neoradar.repos.local.json` at the repo root (gitignored, per-machine), then an upward scan using the
`defaultSubpaths` in `neoradar.repos.json`. If it does not resolve, say so and work from this repo alone;
never guess a path. A sibling repo is normally absent in CI, and that is not an error.

These pairs move in LOCKSTEP; a one-sided edit is a break, not a cleanup:
- `@server/internal/contract/` and `@client/src/NeoRadar.Core/ServerLink/Contract/`
- `@server/internal/contract/testdata/*.json` and `@client/tests/NeoRadar.Core.Tests/ServerLink/Vectors/*.json`
- `@server/internal/contract/vocabulary.json` and `@client/tests/NeoRadar.Core.Tests/ServerLink/vocabulary.json`
- `@server/internal/trajectory/testdata/copx-matcher-cases.json` and
  `@client/tests/NeoRadar.Core.Tests/FutureOwnership/Copx/copx-matcher-cases.json`

Alpha: no backwards-compatibility or fallback layers unless asked, especially in ServerLink. Every process
or data-format change states how it rolls out to the existing sector files. Thousands of controllers use
this, so failure paths are handled and logged, never swallowed. Commits are signed (never `--no-verify`,
never bypass signing), made only when asked and never pushed unless asked; no commit or PR carries
`Co-Authored-By` or any other AI attribution. This block is identical in all six repos.
<!-- /shared:constellation -->
## What this is

`neoradar-cli` is the package authoring tool for NeoRadar: it converts EuroScope sector sources (SCT2/ESE,
ASR profiles, TopSky data files, symbol PNGs) into the client's package format, indexes GeoJSON features,
zips packages for distribution, and builds the server-only artifacts. Node/TypeScript (commonjs),
commander-based; commands live in `src/commands/`, shared helpers in `src/helper/`. Commands: `init`,
`convert`, `topsky-convert`, `index`, `distribute`, `distribute-profiles`, `migrate-labels`, `convert-tags`,
`create-plugin-archives`, `generate-symbols`, `build-airways`, `import-ukcp`, `import-topsky-altimetry`,
`index-navdata`, `push-dataset`.

## The convert pipeline

`convert <packagePath>` (`src/commands/convert.ts`) works on a package environment directory. It finds SCT2
and ESE under `sector_files/` and parses them into GeoJSON datasets plus the NSE `position` section under
`package/datasets/`; converts `ASRs/` to STP profiles (unless `--skip-profiles`; an ASR's
`PLUGIN:TopSky plugin:HideMapData` and `ShowMapData` lines are the profile's `map.hideTags` and
`map.showTags`, lowercased, and `ShowMaps` and `HideMaps` item rows, a hidden map's with `show: "off"`,
`test/asr.test.ts`); generates the symbol texture atlas from `symbols/`; parses `atc-data`; runs the TopSky
pipeline over `topsky/` when that folder exists; runs the indexer (which adds a manifest layer for every new
layer file); and finally emits `server-dataset.json`. It is override-heavy and asks for confirmation first;
the confirmation text is the contract for what it will and will not touch.

One parse produces two independent outputs; nothing is shared between them at runtime:

- **Stages:** `eseParser` and `sctParser` (`sector-file-tools`), `atc-data-parser`, `atlas-generator`
  (`free-tex-packer`), the indexer, `distribute`, `uploadToS3`, `purgeCloudflareCache`, `emitServerDataset`.
- **The client package** (a public download): `package/datasets/*.geojson`, `nse.json` (position only),
  `atc-data.json` (with `copx`), `profiles/*.stp`, the atlas, `manifest.json`. `distribute` zips it to
  `dist/<pkg>.zip` plus a `files/` delta tree and a provider `manifest.json` (schemaVersion 1.0.0), uploads
  to S3 or Cloudflare R2 with `--publish`, purges the Cloudflare cache, and records the release on the server.
  Every `files[].path` is written with `/` whatever the OS (`toManifestPath`). The client reads it through
  `PackageProviderSettings`.
- **A release** is recorded with `POST /v1/{vacc}/admin/package/releases` under the staff token
  (`src/helper/publish/release-call.ts`): `distribute --publish --vacc --server` posts kind `package` with
  `profilesRevision: 0`, which it writes into the provider manifest. `distribute-profiles` publishes a
  profiles-only release over the published package of the same version: it reads the vAcc's manifest URL
  from the public `GET /v1/vacc-packages`, refuses when the version differs, when any file outside
  `profiles/` differs from the published `files[]`, or when an added or changed `.stp` names a map item,
  layer or system the package lacks (`src/helper/profile-references.ts`; sound on the working copy because
  every other file is then byte-identical to the published one). It uploads the changed `profiles/` files,
  writes the manifest with `profilesRevision` one higher, then deletes the removed ones (every delta-tree
  write and delete only through `ProfilesDeltaTree`, guarded to `profiles/`), purges, then posts kind
  `profiles`; a refused purge stops before the post; the zip is never rebuilt. A
  refused release exits non-zero and the upload stays; `--release-only` posts again without uploading.
- **The server dataset** (an operator upload): `emitServerDataset` writes `<envRoot>/server-dataset.json`
  next to `package/` (`.claude/rules/server-dataset-and-nse.md`). It reaches the server one of two ways, both
  landing in the same version history (`@server` `docs/how-the-server-works.md` §3.6): `neoradar-cli
  push-dataset` over the staff routes `/v1/{vacc}/admin/datasets/*` (stage, the server's review, publish once
  the vAcc id is typed), or `neoradar-server import-vacc` on the host (no review). The server stages, diffs
  and publishes it, and serves procedures, routes, squawk allocation and 4D prediction to connected clients
  over the ServerLink config channel.

## Licensed databases are never packaged

`build-airways` compiles `airway.txt` and `isec.txt` into airways.db: Navigraph-derived, licensed,
server-only. Its default output is `<navDataPath>/server-artifacts/airways.db`, deliberately outside any
package. navdata.db is the same class of file; open-navdata.db is uploaded straight to the server through
the hub's `/admin/navdata` page. The AIRAC and navdata versions a vAcc is pinned to are hub-managed
(`/admin/airac`, `/admin/navdata`, `/{vacc}/airac`, `/{vacc}/navdata`), not CLI-managed. The CLI does not
build open-navdata.db, but `index-navdata <dbPath>` adds the two lookup indexes the client reads it through
(`airports.icao_code`, `runways.airport_ident`); run it on the file before the upload or the copy in the
client's data root. It is safe to run again.

`src/helper/publish/file-scanner.ts` is the guard, and it detects two ways: the filename (`airways.db` and
`navdata.db` plus their `-wal`/`-shm`/`-journal` sidecars, which hold live database pages) and the SQLite
header, so a renamed database is still caught. Both `convert` and `distribute` call
`assertNoLicensedArtifacts(<env>/package, ...)` before doing any work and **refuse the run** (message and
`process.exitCode = 1`) if the package folder holds one. The `distribute` copy loop and `processAllFiles`
still filter licensed files as a second line of defence. Refusal, not a warning: the earlier warn-and-drop
behaviour let two locally built zips ship a 40 MB airways.db.

## Schemas

`@schemas` describes the package and system files this CLI writes and the client reads. The CLI keeps
vendored copies in `src/definitions/` and validates with `ajv` only the labels section (`convert-tags`),
`cas.json`, `pathRules.json`, `runwayPreferences.json`, `data/holds.geojson` and `data/altimetry.json`; the copies are held equal with
`@schemas` by tests, and `pnpm sync-vendored` refreshes them (and `convert-tags`' catalogue of the client's aircraft keys); `--check` only reports. `init-package` and the converters write everything else (manifest, profiles, systems,
`datasets/atc-data.json`, `server-dataset.json`) from hand-rolled types in `src/definitions/`, and nothing
validates the result. Nothing in `@schemas` covers `atc-data.json` or `server-dataset.json`; the types in
`src/definitions/package-atc-data.ts` are their only description.

## Where to look

Rules files in `.claude/rules/` load when a matching source file is read.

| Topic | File |
|-------|------|
| ESE `Only ...` handles, `DISPLAY`, `DEPAPT`/`ARRAPT`/`GUEST`, volume `order` and `owners`, placeholder sectors | `ese-parsing.md` |
| The `[RADAR]` section and `datasets/radars.json` | `radar-section.md` |
| `topsky/` files, dispatch by name, the DST fold, rollouts | `topsky-pipeline.md` |
| TopSky maps: drawings, `showWhen`, filters, linking, the layer file header | `topsky-maps.md` |
| The vAcc's `data/` folder, importers, `cas.json` | `vacc-reference-data.md` |
| `convert-tags`: EuroScope tag family to a `labels.json` airborne section | `convert-tags.md` |
| `server-dataset.json` and the slim `nse.json` | `server-dataset-and-nse.md` |

Skills in `.claude/skills/`: `cross-repo-contract-change`, `package-config-field`.

## Build and test

The repo is pnpm-managed (`packageManager: pnpm@10.0.0`). `npm run` also works for the scripts, or invoke
the tools directly:

```bash
pnpm build      # node scripts/get-version.js (regenerates src/version.json) + tsc
pnpm typecheck  # tsc -p tsconfig.test.json --noEmit (covers src/ and test/)
pnpm test       # tsc -p tsconfig.test.json && node --test "dist-test/test/*.test.js"
```

Direct equivalent when the scripts are unavailable: `./node_modules/.bin/tsc` (build) and
`./node_modules/.bin/tsc -p tsconfig.test.json && node --test "dist-test/test/*.test.js"`. Tests are
`node:test` files in `test/`, compiled to `dist-test/` first; the glob means a new `test/*.test.ts` is
picked up without editing package.json.

`dist/` is TRACKED in git; after changing `src/`, rebuild so `dist/` matches, and commit both. CI enforces
this (`.github/workflows/ci.yml`) with a `git diff --exit-code` over `dist/`, excluding `dist/version.json`
whose `buildTime` changes on every build.

<!-- shared:writing-rules -->
## Writing rules

These hold for code, comments, docs, UI copy and commit messages in every repo; the hook in
`.claude/hooks/style-check.sh` flags the first four on each edit.
- UK English.
- No em dashes anywhere. Use a period, semicolon, colon or middot.
- C#: explicit types, never `var`.
- A comment says only what the code cannot, in at most two lines. It never restates the code, narrates
  history or explains a mechanism in prose; if it needs more room, the name is wrong.
- A comment never cites a roadmap, phase, wave, track, card, backlog, plan or decision id (`P8`, `Wave 3`,
  `C1-D7`, `B110`, `G-TOOL-04`). It states what the code does in terms that stay true once the plan is
  done; where a pointer helps, it names a test or a method.
- Names carry the meaning: a loop or action is verb first, data is a noun, an event is past tense.
- A comment MAY state a thread, a lock or gate, a unit, a sentinel or an ordering, and must be true: re-read the
  code before writing or keeping one.
This block is identical in all six repos.
<!-- /shared:writing-rules -->
