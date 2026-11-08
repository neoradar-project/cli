---
paths:
  - "src/helper/server-dataset.ts"
  - "src/helper/path-rules.ts"
  - "src/helper/runway-preferences.ts"
  - "src/helper/nse.ts"
  - "src/commands/converter/ese.ts"
  - "src/commands/indexer.ts"
  - "src/commands/convert.ts"
  - "src/definitions/path-rules.schema.json"
  - "src/definitions/runway-preferences.schema.json"
  - "src/definitions/package-atc-data.ts"
  - "test/server-dataset.test.ts"
  - "test/path-rules.test.ts"
  - "test/runway-preferences.test.ts"
---
# server-dataset.json and the slim nse.json

## server-dataset.json

`src/helper/server-dataset.ts` emits the raw-importer-inputs artifact the panel stages:
envelope `{format: "neoradar-server-dataset", formatVersion: 1, namespace,
packageVersion, generator, generatedAt, atcDataSha256, nseSha256, areaActivation, [pathRules], [runwayPreferences], [holds], [altimetry], atcData, nse}` where
`holds` and `altimetry` are `data/holds.geojson` and `data/altimetry.json` (`vacc-reference-data.md`) spliced as compact JSON without `$schema`,
each present only when its file is, and
`areaActivation` is `{ aupUrl }` from `TopSkySettings.txt` `HTTP_AUP_URL` (`{}` without one; the server
polls it and relays the vAcc's airspace use plan to its sessions, and its upload refuses a URL that
is not absolute http or https) and
`pathRules` (present only when the package environment root holds a `pathRules.json`, beside `config.json`: the
vAcc's override of the server's predicted-path values, `@schemas/datasets/path-rules.schema.json`, checked by
`src/helper/path-rules.ts` against a vendored copy in `src/definitions/`; `$schema` is dropped, the rest spliced as
compact JSON; a file that fails the schema, is not JSON or names another vAcc than the manifest namespace stops the
convert before anything is overwritten, and no file means no key, so the server keeps its defaults) and
`runwayPreferences` (the same in every respect for `runwayPreferences.json`: the vAcc's runway configurations the
server picks from where no runway is set, `@schemas/datasets/runway-preferences.schema.json`, checked by
`src/helper/runway-preferences.ts`; no file means no key, so the server picks from the wind alone) and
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
