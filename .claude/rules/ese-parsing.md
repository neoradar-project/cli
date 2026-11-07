---
paths:
  - "src/helper/ese-helper.ts"
  - "src/commands/converter/ese.ts"
  - "src/commands/converter/atc-data-parser.ts"
  - "src/commands/converter/nse/**"
  - "test/ese-*.test.ts"
  - "test/atc-data*.test.ts"
---
# ESE parsing: the `Only ...` blocks, DISPLAY, and the DEPAPT, ARRAPT and GUEST lines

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
`airways.db` sits inside `package/` and `convert` refuses the run (see `CLAUDE.md` § Licensed databases are never packaged);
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
