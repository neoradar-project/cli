# Fixture: EuroScope tags to labels.json

Source: Tags.txt, TAGFAMILY Fixture (line 2).

## Decisions (30)

- EuroScope item 4: Altitude: computedAltitude (format "altitude") (decisions file)
- TopSky plugin item 22: CALLSIGN: callsign (decisions file)
- TopSky plugin function 12: Open CFL menu: cfl (decisions file)
- Mystery Plugin item 7 (no table for this plugin): static text "MYS" (decisions file)
- Mystery Plugin function 5 (no table for this plugin): left out (decisions file)
- TopSky plugin item 246: CFL (Cleared Flight Level) (2+) (unselected track): computedCFL (format "altitude", applyWhen ["NOT",[["in","attentionState","0 1"]]]) (decisions file)
- TopSky plugin item 43: CFL (Cleared Flight Level): clearedFlightLevel (format "altitude", placeholder "CFL") (decisions file)
- EuroScope function 6: Toggle next sector ID/freq display: left out (decisions file)
- EuroScope item 39: TSSR text: text "TSSR" (exact table)
- EuroScope item 2: Squawk: squawk (exact table)
- EuroScope item 9: Callsign: callsign (exact table)
- TopSky plugin item 78: Dummy item - Detailed tag: draws nothing, written as nothing (exact table). TopSky's marker for a detailed tag; it draws nothing.
- EuroScope function 7: Open flight plan dialog box: fpDialog (exact table)
- EuroScope item 26: Sector indicator: sectorIndicator (exact table)
- EuroScope item 29: Sector entry/exit altitude: sectorEntryExitLevel (format "flightLevel") (exact table)
- EuroScope function 23: Open COPN altitude coordination list: copnAltitudeMenu (exact table)
- EuroScope function 29: Edit scratch pad string: triggerScratchpad (exact table)
- EuroScope item 20: Temporary altitude: temporaryAltitude (format "altitude", placeholder "---") (exact table). An ILS or visual approach clearance reads 1 or 2 where EuroScope draws its glyph; a package maps them with its own rule.
- EuroScope function 11: Open temporary altitude popup list: cfl (exact table)
- EuroScope item 52: Sector exit level: sectorExitLevel (format "flightLevel") (exact table)
- EuroScope function 26: Open COPN/COPX altitude coordination list: coordinationMenu (exact table)
- EuroScope item 19: Scratch pad: scratchpad (exact table)
- tag type 0: Primary only: applyWhen ["==","correlationState","0"] (fixed rule)
- tag type 1: Uncorrelated A+C mode: applyWhen ["AND",[["==","correlationState","1"],["NOT",[["AND",[[">=","radarCoverage","4"],["in","surveillanceCapability","3 4"]]]]]]] (fixed rule)
- tag type 2: Uncorrelated S mode: applyWhen ["AND",[["==","correlationState","1"],["AND",[[">=","radarCoverage","4"],["in","surveillanceCapability","3 4"]]]]] (fixed rule)
- tag type 3: Correlated A+C mode: applyWhen ["AND",[["in","correlationState","2 3"],["NOT",[["in","surveillanceCapability","3 4"]]]]] (fixed rule)
- tag type 4: Correlated S mode: applyWhen ["AND",[["in","correlationState","2 3"],["in","surveillanceCapability","3 4"]]] (fixed rule)
- tagging level Untagged: kUnconcerned, kNotified, kIntruder, kConcerned; an unidentified track's Untagged rows serve every state (fixed rule)
- tagging level Tagged: kIncomingTransfer, kAssumed, kOutgoingTransfer (fixed rule)
- tagging level Detailed: detailed: true, the hovered tag, for every attention state (fixed rule)

## Not carried (16)

- Fixture: Primary only, tagged (slot 8) is never shown: EuroScope cannot tag an unidentified track up
- Fixture: Uncorrelated A+C mode, tagged (slot 11) is never shown: EuroScope cannot tag an unidentified track up
- Fixture: Uncorrelated S mode, tagged (slot 14) is never shown: EuroScope cannot tag an unidentified track up
- EuroScope function 6: Toggle next sector ID/freq display: left out; it does: Swaps the sector indicator between the controller ID and the frequency
- Fixture, Correlated A+C mode, tagged, row 2: EuroScope item 20: Temporary altitude starts at column 4 at the earliest; NeoRadar has no minimum position
- Fixture, Correlated A+C mode, untagged, row 1: EuroScope item 52: Sector exit level is coloured in user colour 3; a catalog-only labels.json cannot say that, a package rule can
- Fixture, Correlated A+C mode, untagged, row 2: UK Controller Plugin item 101: Intention Code is hidden by default and left out
- Fixture, Correlated A+C mode, untagged, row 2: EuroScope item 19: Scratch pad is coloured in user colour 1; a catalog-only labels.json cannot say that, a package rule can
- Mystery Plugin function 5 (no table for this plugin): left out; it does: not known
- Fixture, Correlated S mode, tagged, row 2: EuroScope item 20: Temporary altitude starts at column 4 at the earliest; NeoRadar has no minimum position
- Fixture, Correlated S mode, untagged, row 1: EuroScope item 52: Sector exit level is coloured in user colour 3; a catalog-only labels.json cannot say that, a package rule can
- Fixture, Correlated S mode, untagged, row 2: UK Controller Plugin item 101: Intention Code is hidden by default and left out
- Fixture, Correlated S mode, untagged, row 2: EuroScope item 19: Scratch pad is coloured in user colour 1; a catalog-only labels.json cannot say that, a package rule can
- Fixture: Flight plan track left out: NeoRadar draws no flight-plan-only track
- Fixture: Ground S mode left out: EuroScope uses it only on a screen in a ground mode, and this is a radar screen (--screen radar)
- Fixture: Ground no radar left out: EuroScope uses it only on a screen in a ground mode, and this is a radar screen (--screen radar)

## Notes (9)

- Screen: radar; the ground section holds the same variants as the airborne one
- EuroScope option m_AllowAssumedACTagDown: 0 (default, the UK AC screen's value)
- EuroScope option m_AllowConcernedACTagDown: 1 (default, the UK AC screen's value)
- EuroScope option m_AllowCorrelatedTAGDown: 1 (default, the UK AC screen's value)
- EuroScope option m_ShowDetailedOverUntagged: 1 (default, the UK AC screen's value)
- An assumed flight is Tagged whatever m_AllowAssumedACTagDown says, because EuroScope tags a flight up when it is assumed
- m_AllowConcernedACTagDown 0 moves kNotified and kConcerned to Tagged (EuroScope's states 1 and 2); kIntruder stays Untagged, as EuroScope has no such state to force
- No variant names applyToFilterStates, so traffic outside the profile's altitude filters draws no tag, as EuroScope draws no filtered target
- The decisions file's answers for level|untagged-tagged, option|default-hidden, tagType|5, tagType|6, tagType|7 are ignored: tag types, tagging levels and default-hidden items follow the fixed rule
