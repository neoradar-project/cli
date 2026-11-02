# Fixture: EuroScope tags to labels.json

Source: Tags.txt, TAGFAMILY Fixture (line 2).

## Decisions (38)

- tag type 5: Flight plan track: airborne, correlationState 3 (coasting) (decisions file)
- tag type 6: Ground S mode: the ground section, every aircraft on the ground (decisions file)
- tag type 7: Ground no radar: leave out (decisions file)
- tagging levels Untagged and Tagged: Tagged while a handoff is in progress or assumed (kIncomingTransfer, kAssumed, kOutgoingTransfer); Untagged otherwise (decisions file)
- TopSky plugin item 22: CALLSIGN: callsign (decisions file)
- TopSky plugin function 12: Open CFL menu: cfl (decisions file)
- items hidden by default: keep them, in the toggle group HIDDEN (decisions file)
- UK Controller Plugin item 101: Intention Code: left out (decisions file)
- Mystery Plugin item 7 (no table for this plugin): static text "MYS" (decisions file)
- Mystery Plugin function 5 (no table for this plugin): left out (decisions file)
- EuroScope item 4: Altitude: computedAltitude (format "altitude") (decisions file)
- TopSky plugin item 246: CFL (Cleared Flight Level) (2+) (unselected track): computedCFL (format "altitude", applyWhen ["NOT",[["in","attentionState","0 1"]]]) (decisions file)
- TopSky plugin item 43: CFL (Cleared Flight Level): clearedFlightLevel (format "altitude", placeholder "CFL") (decisions file)
- EuroScope function 6: Toggle next sector ID/freq display: left out (decisions file)
- EuroScope item 81: Airline callsign: callsign (truncate [0,3]) (decisions file)
- EuroScope item 9: Callsign: callsign (exact table)
- EuroScope item 15: Tracking controller ID: ownedByID (placeholder "--") (exact table)
- EuroScope item 39: TSSR text: text "TSSR" (exact table)
- EuroScope item 2: Squawk: squawk (exact table)
- TopSky plugin item 78: Dummy item - Detailed tag: draws nothing, written as nothing (exact table). TopSky's marker for a detailed tag; it draws nothing.
- EuroScope function 7: Open flight plan dialog box: fpDialog (exact table)
- EuroScope item 26: Sector indicator: sectorIndicator (exact table)
- EuroScope item 29: Sector entry/exit altitude: sectorEntryExitLevel (format "flightLevel") (exact table)
- EuroScope function 23: Open COPN altitude coordination list: copnAltitudeMenu (exact table)
- TopSky plugin item 72: Dummy item - Not detailed tag: draws nothing, written as nothing (exact table). TopSky's marker for an untagged or tagged tag; it draws nothing.
- EuroScope function 29: Edit scratch pad string: triggerScratchpad (exact table)
- EuroScope item 20: Temporary altitude: temporaryAltitude (format "altitude", placeholder "---") (exact table). An ILS or visual approach clearance reads 1 or 2 where EuroScope draws its glyph; a package maps them with its own rule.
- EuroScope function 11: Open temporary altitude popup list: cfl (exact table)
- EuroScope item 52: Sector exit level: sectorExitLevel (format "flightLevel") (exact table)
- EuroScope function 26: Open COPN/COPX altitude coordination list: coordinationMenu (exact table)
- EuroScope item 19: Scratch pad: scratchpad (exact table)
- EuroScope item 16: Aircraft type: acShortType (exact table)
- tag type 0: Primary only: applyWhen ["==","correlationState","0"] (exact table)
- tag type 1: Uncorrelated A+C mode: applyWhen ["AND",[["==","correlationState","1"],["NOT",[["AND",[[">=","radarCoverage","4"],["in","surveillanceCapability","3 4"]]]]]]] (exact table)
- tag type 2: Uncorrelated S mode: applyWhen ["AND",[["==","correlationState","1"],["AND",[[">=","radarCoverage","4"],["in","surveillanceCapability","3 4"]]]]] (exact table)
- tag type 3: Correlated A+C mode: applyWhen ["AND",[["in","correlationState","2 3"],["NOT",[["in","surveillanceCapability","3 4"]]]]] (exact table)
- tag type 4: Correlated S mode: applyWhen ["AND",[["in","correlationState","2 3"],["in","surveillanceCapability","3 4"]]] (exact table)
- tagging level Detailed: detailed: true, the hovered tag (exact table)

## Not carried (13)

- Fixture: Primary only, tagged (slot 8) is never shown, because EuroScope cannot tag an unidentified track up
- Fixture: Uncorrelated A+C mode, tagged (slot 11) is never shown, because EuroScope cannot tag an unidentified track up
- Fixture: Uncorrelated S mode, tagged (slot 14) is never shown, because EuroScope cannot tag an unidentified track up
- EuroScope function 6: Toggle next sector ID/freq display: left out; it does: Swaps the sector indicator between the controller ID and the frequency
- Fixture, Correlated A+C mode, tagged, row 2: EuroScope item 20: Temporary altitude starts at column 4 at the earliest; NeoRadar has no minimum position
- Fixture, Correlated A+C mode, untagged, row 1: EuroScope item 52: Sector exit level is coloured in user colour 3; a catalog-only labels.json cannot say that, a package rule can
- UK Controller Plugin item 101: Intention Code: left out; it shows: The UK intention code for the flight's exit point or destination, from the plugin's intention code rules
- Fixture, Correlated A+C mode, untagged, row 2: EuroScope item 19: Scratch pad is coloured in user colour 1; a catalog-only labels.json cannot say that, a package rule can
- Mystery Plugin function 5 (no table for this plugin): left out; it does: not known
- Fixture, Correlated S mode, tagged, row 2: EuroScope item 20: Temporary altitude starts at column 4 at the earliest; NeoRadar has no minimum position
- Fixture, Correlated S mode, untagged, row 1: EuroScope item 52: Sector exit level is coloured in user colour 3; a catalog-only labels.json cannot say that, a package rule can
- Fixture, Correlated S mode, untagged, row 2: EuroScope item 19: Scratch pad is coloured in user colour 1; a catalog-only labels.json cannot say that, a package rule can
- Fixture: Ground no radar left out; aircraft on the ground take the airborne tags

## Notes (1)

- No variant names applyToFilterStates, so traffic outside the profile's altitude filters draws no tag, as EuroScope draws no filtered target
