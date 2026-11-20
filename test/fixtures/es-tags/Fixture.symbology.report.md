# Fixture: EuroScope tags to labels.json

Source: Tags.txt, TAGFAMILY Fixture (line 2).

## Decisions (34)

- EuroScope item 4: Altitude: computedAltitude (format "altitude") (decisions file)
- TopSky plugin item 22: CALLSIGN: callsign (decisions file)
- TopSky plugin function 12: Open CFL menu: cfl (decisions file)
- Mystery Plugin item 7 (no table for this plugin): static text "MYS" (decisions file)
- Mystery Plugin function 5 (no table for this plugin): left out (decisions file)
- TopSky plugin item 246: CFL (Cleared Flight Level) (2+) (unselected track): computedCFL (format "altitude", applyWhen ["NOT",[["in","attentionState","0 1"]]]) (decisions file)
- TopSky plugin item 43: CFL (Cleared Flight Level): clearedFlightLevel (format "altitude", placeholder "CFL") (decisions file)
- EuroScope function 6: Toggle next sector ID/freq display: left out (decisions file)
- the Datablock colour redundant: {"choice":"outgoing-transfer"} (decisions file)
- the colour of the kIntruder attention state: {"choice":"non-concerned"} (decisions file)
- the leader line colour of kNotified and kConcerned: {"choice":"notified"} (decisions file)
- the Datablock coordination colours: {"choice":"by-negotiation"} (decisions file)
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
- tagging level Untagged: kUnconcerned, kNotified, kIntruder, kConcerned, kRedundant; an unidentified track's Untagged rows serve every state (fixed rule)
- tagging level Tagged: kIncomingTransfer, kAssumed, kOutgoingTransfer (fixed rule)
- tagging level Detailed: detailed: true, the hovered tag, for every attention state (fixed rule)

## Not carried (30)

- Fixture: Primary only, tagged (slot 8) is never shown: EuroScope cannot tag an unidentified track up
- Fixture: Uncorrelated A+C mode, tagged (slot 11) is never shown: EuroScope cannot tag an unidentified track up
- Fixture: Uncorrelated S mode, tagged (slot 14) is never shown: EuroScope cannot tag an unidentified track up
- Fixture, Correlated A+C mode, detailed, row 2: EuroScope item 4: Altitude is coloured by EuroScope's second attention mode (a handoff to me in notified, a handoff from me in assumed, an early notified flight in non concerned); the draft colours it by the style variant
- EuroScope function 6: Toggle next sector ID/freq display: left out; it does: Swaps the sector indicator between the controller ID and the frequency
- Fixture, Correlated A+C mode, detailed, row 2: EuroScope item 26: Sector indicator is coloured by EuroScope's second attention mode (a handoff to me in notified, a handoff from me in assumed, an early notified flight in non concerned); the draft colours it by the style variant
- Fixture, Correlated A+C mode, detailed, row 3: EuroScope item 29: Sector entry/exit altitude is coloured by EuroScope's second attention mode (a handoff to me in notified, a handoff from me in assumed, an early notified flight in non concerned); the draft colours it by the style variant
- Fixture, Correlated A+C mode, tagged, row 2: EuroScope item 4: Altitude is coloured by EuroScope's second attention mode (a handoff to me in notified, a handoff from me in assumed, an early notified flight in non concerned); the draft colours it by the style variant
- Fixture, Correlated A+C mode, tagged, row 2: EuroScope item 20: Temporary altitude is coloured by EuroScope's second attention mode (a handoff to me in notified, a handoff from me in assumed, an early notified flight in non concerned); the draft colours it by the style variant
- Fixture, Correlated A+C mode, tagged, row 2: EuroScope item 20: Temporary altitude starts at column 4 at the earliest; NeoRadar has no minimum position
- Fixture, Correlated A+C mode, untagged, row 1: EuroScope item 52: Sector exit level is coloured in user colour 3; a catalog-only labels.json cannot say that, a package rule can
- Fixture, Correlated A+C mode, untagged, row 1: EuroScope item 1: Static string is coloured by EuroScope's second attention mode (a handoff to me in notified, a handoff from me in assumed, an early notified flight in non concerned); the draft colours it by the style variant
- Fixture, Correlated A+C mode, untagged, row 2: UK Controller Plugin item 101: Intention Code is hidden by default and left out
- Fixture, Correlated A+C mode, untagged, row 2: EuroScope item 19: Scratch pad is coloured in user colour 1; a catalog-only labels.json cannot say that, a package rule can
- Mystery Plugin function 5 (no table for this plugin): left out; it does: not known
- Fixture, Correlated S mode, detailed, row 2: EuroScope item 4: Altitude is coloured by EuroScope's second attention mode (a handoff to me in notified, a handoff from me in assumed, an early notified flight in non concerned); the draft colours it by the style variant
- Fixture, Correlated S mode, detailed, row 2: EuroScope item 26: Sector indicator is coloured by EuroScope's second attention mode (a handoff to me in notified, a handoff from me in assumed, an early notified flight in non concerned); the draft colours it by the style variant
- Fixture, Correlated S mode, detailed, row 3: EuroScope item 29: Sector entry/exit altitude is coloured by EuroScope's second attention mode (a handoff to me in notified, a handoff from me in assumed, an early notified flight in non concerned); the draft colours it by the style variant
- Fixture, Correlated S mode, tagged, row 2: EuroScope item 4: Altitude is coloured by EuroScope's second attention mode (a handoff to me in notified, a handoff from me in assumed, an early notified flight in non concerned); the draft colours it by the style variant
- Fixture, Correlated S mode, tagged, row 2: EuroScope item 20: Temporary altitude is coloured by EuroScope's second attention mode (a handoff to me in notified, a handoff from me in assumed, an early notified flight in non concerned); the draft colours it by the style variant
- Fixture, Correlated S mode, tagged, row 2: EuroScope item 20: Temporary altitude starts at column 4 at the earliest; NeoRadar has no minimum position
- Fixture, Correlated S mode, untagged, row 1: EuroScope item 52: Sector exit level is coloured in user colour 3; a catalog-only labels.json cannot say that, a package rule can
- Fixture, Correlated S mode, untagged, row 1: EuroScope item 1: Static string is coloured by EuroScope's second attention mode (a handoff to me in notified, a handoff from me in assumed, an early notified flight in non concerned); the draft colours it by the style variant
- Fixture, Correlated S mode, untagged, row 2: UK Controller Plugin item 101: Intention Code is hidden by default and left out
- Fixture, Correlated S mode, untagged, row 2: EuroScope item 19: Scratch pad is coloured in user colour 1; a catalog-only labels.json cannot say that, a package rule can
- Fixture: Flight plan track left out: NeoRadar draws no flight-plan-only track
- Fixture: Ground S mode and Ground no radar left out: ground tags are authored separately: a Tags.txt cannot describe NeoRadar's ground section
- Leader line: EuroScope aims it at the centre of the tag's primary item and draws none while that item shows nothing; NeoRadar aims at the tag's centre, stops at the tag's edge and draws it whenever the style variant has a leaderLineColor, and has no primary item
- Leader line: EuroScope's pen takes the colour entry's line weight and style; NeoRadar's leader has a colour and no width or dash setting
- Leader line and items: while EuroScope's conflict detection tool runs, a tag it does not involve is drawn in the dimmed at conflict detection colour; NeoRadar has no such tool

## Symbology (44)

- TopSky plugin item 22: CALLSIGN is a plugin item: it takes the attention-state colours, as EuroScope gives a plugin item; the plugin's own colouring is not converted
- TopSky plugin item 43: CFL (Cleared Flight Level) is a plugin item: it takes the attention-state colours, as EuroScope gives a plugin item; the plugin's own colouring is not converted
- TopSky plugin item 246: CFL (Cleared Flight Level) (2+) (unselected track) is a plugin item: it takes the attention-state colours, as EuroScope gives a plugin item; the plugin's own colouring is not converted
- Mystery Plugin item 7 (no table for this plugin) is a plugin item: it takes the attention-state colours, as EuroScope gives a plugin item; the plugin's own colouring is not converted
- Datablock:non concerned (line 5) rgb(128, 128, 128): textColor and leaderLineColor of an unidentified track and of the last style variant; textColor of the style variant for kUnconcerned; leaderLineColor of the style variant for kUnconcerned; textColor of the style variant for kIntruder; leaderLineColor of the style variant for kIntruder. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:notified (line 6) rgb(255, 255, 0): textColor of the style variant for kNotified; leaderLineColor of the style variant for kNotified; textColor of the style variant for kConcerned; leaderLineColor of the style variant for kConcerned; leaderLineColor of the style variant for kIncomingTransfer. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:assumed (line 7) rgb(0, 255, 0): textColor of the style variant for kAssumed; leaderLineColor of the style variant for kAssumed. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:transfer to me initiated (line 8) rgb(0, 255, 255): textColor of the style variant for kIncomingTransfer. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:redundant (line 9) rgb(64, 64, 64): textColor of the style variant for kOutgoingTransfer; leaderLineColor of the style variant for kOutgoingTransfer; textColor of the style variant for kRedundant; leaderLineColor of the style variant for kRedundant. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:information (line 10) rgb(255, 128, 0): used by no item the draft draws. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:even flight level (line 11) rgb(255, 0, 0): used by no item the draft draws. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:odd flight level (line 12) rgb(255, 0, 0): used by no item the draft draws. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:arrivals (line 13) rgb(0, 0, 255): used by no item the draft draws. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:departures (line 14) rgb(255, 0, 255): used by no item the draft draws. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:user 1 (line 15) rgb(255, 255, 255): Fixture, Correlated A+C mode, untagged, row 2: EuroScope item 19: Scratch pad; Fixture, Correlated S mode, untagged, row 2: EuroScope item 19: Scratch pad. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:user 2 (line 16) rgb(1, 0, 0): used by no item the draft draws. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:user 3 (line 17) rgb(2, 0, 0): Fixture, Correlated A+C mode, untagged, row 1: EuroScope item 52: Sector exit level; Fixture, Correlated S mode, untagged, row 1: EuroScope item 52: Sector exit level. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:user 4 (line 18) rgb(3, 0, 0): used by no item the draft draws. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:user 5 (line 19) rgb(4, 0, 0): used by no item the draft draws. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:user 6 (line 20) rgb(5, 0, 0): used by no item the draft draws. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:emergency (line 21) rgb(255, 0, 0): textColor and leaderLineColor while squawk is 7700, the style variant ahead of the attention colours. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:ongoing requested by me (line 22) rgb(0, 128, 255): Fixture, Correlated A+C mode, detailed, row 2: EuroScope item 26: Sector indicator while coordinationState is 2; Fixture, Correlated A+C mode, detailed, row 3: EuroScope item 29: Sector entry/exit altitude while coordinationState is 2 and coordinationKind 1; Fixture, Correlated S mode, detailed, row 2: EuroScope item 26: Sector indicator while coordinationState is 2; Fixture, Correlated S mode, detailed, row 3: EuroScope item 29: Sector entry/exit altitude while coordinationState is 2 and coordinationKind 1. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:ongoing requested by other (line 23) rgb(255, 0, 128): Fixture, Correlated A+C mode, detailed, row 2: EuroScope item 26: Sector indicator while coordinationState is 1; Fixture, Correlated A+C mode, detailed, row 3: EuroScope item 29: Sector entry/exit altitude while coordinationState is 1 and coordinationKind 1; Fixture, Correlated S mode, detailed, row 2: EuroScope item 26: Sector indicator while coordinationState is 1; Fixture, Correlated S mode, detailed, row 3: EuroScope item 29: Sector entry/exit altitude while coordinationState is 1 and coordinationKind 1. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:ongoing accepted (line 24) rgb(0, 128, 0): Fixture, Correlated A+C mode, detailed, row 2: EuroScope item 26: Sector indicator while coordinationState is 3; Fixture, Correlated A+C mode, detailed, row 3: EuroScope item 29: Sector entry/exit altitude while coordinationState is 3 and coordinationKind 1; Fixture, Correlated S mode, detailed, row 2: EuroScope item 26: Sector indicator while coordinationState is 3; Fixture, Correlated S mode, detailed, row 3: EuroScope item 29: Sector entry/exit altitude while coordinationState is 3 and coordinationKind 1. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:ongoing refused (line 25) rgb(128, 0, 0): Fixture, Correlated A+C mode, detailed, row 2: EuroScope item 26: Sector indicator while coordinationState is 4; Fixture, Correlated A+C mode, detailed, row 3: EuroScope item 29: Sector entry/exit altitude while coordinationState is 4 and coordinationKind 1; Fixture, Correlated S mode, detailed, row 2: EuroScope item 26: Sector indicator while coordinationState is 4; Fixture, Correlated S mode, detailed, row 3: EuroScope item 29: Sector entry/exit altitude while coordinationState is 4 and coordinationKind 1. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:detailed background (line 26) rgb(0, 0, 128): detailedBackgroundColor of every style variant (m_TransparentDetailedTagBackground: 0 (default, the UK AC screen's value)). Size 2.8 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:active item background (line 27) rgb(255, 255, 255): not used: m_TransparentDetailedTagSelectedItemBackground: 1 (default, the UK AC screen's value), and NeoRadar has no per-item hover highlight. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:arrival background (line 28) rgb(0, 0, 64): not used: m_UseArrDepTagBgColor: 0 (default, the UK AC screen's value). Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:departure background (line 29) rgb(0, 64, 0): not used: m_UseArrDepTagBgColor: 0 (default, the UK AC screen's value). Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:AC list background (line 30) rgb(70, 70, 70): not a label setting: an aircraft list's style in lists.yaml (SET_TransparentAcListBackground: 1 (default, the UK AC screen's value)). Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:AC list selected background (line 31) rgb(37, 40, 48): not a label setting: an aircraft list's style in lists.yaml (m_TransparentAcListSelectedBackground: 0 (default, the UK AC screen's value)). Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:dimmed at conflict detection (line 32) rgb(80, 80, 80): not a label setting: the conflict detection display. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:SCTA warning rectangle (line 33) rgb(255, 0, 0): not a label setting: STCA visuals belong to the mapstyle or policy. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style solid and text alignment 7 are not label settings
- Datablock:SCTA warning leader (line 34) rgb(255, 0, 0): not a label setting: STCA visuals belong to the mapstyle or policy. Size 3.2 not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight 0, line style dash-dot and text alignment 7 are not label settings
- The other sections of <fixtures>/Symbology.txt are not label settings and are not read: Airports (1), Fixes (1)
- EuroScope option m_DoNotUseAcceptedColor: 0 (default, the UK AC screen's value)
- EuroScope option m_DoNotUseRefusedColor: 0 (default, the UK AC screen's value)
- EuroScope option m_TransparentTagBackground: 1 (default, the UK AC screen's value)
- EuroScope option m_TransparentDetailedTagBackground: 0 (default, the UK AC screen's value)
- EuroScope option m_TransparentDetailedTagSelectedItemBackground: 1 (default, the UK AC screen's value)
- EuroScope option m_UseArrDepTagBgColor: 0 (default, the UK AC screen's value)
- EuroScope option SET_TransparentAcListBackground: 1 (default, the UK AC screen's value)
- EuroScope option m_TransparentAcListSelectedBackground: 0 (default, the UK AC screen's value)
- Untagged and Tagged tags: no backgroundColor, so no background (transparent tag background). The hovered tag: detailedBackgroundColor, the detailed background colour

## Notes (8)

- EuroScope option m_AllowAssumedACTagDown: 0 (default, the UK AC screen's value)
- EuroScope option m_AllowConcernedACTagDown: 1 (default, the UK AC screen's value)
- EuroScope option m_AllowCorrelatedTAGDown: 1 (default, the UK AC screen's value)
- EuroScope option m_ShowDetailedOverUntagged: 1 (default, the UK AC screen's value)
- An assumed flight is Tagged whatever m_AllowAssumedACTagDown says, because EuroScope tags a flight up when it is assumed
- m_AllowConcernedACTagDown 0 moves kNotified and kConcerned to Tagged (EuroScope's states 1 and 2); kIntruder stays Untagged, as EuroScope has no such state to force, and kRedundant (a flight handed off and accepted) is never moved: it is not one of those states
- No variant names applyToFilterStates, so traffic outside the profile's altitude filters draws no tag, as EuroScope draws no filtered target
- The decisions file's answers for level|untagged-tagged, option|default-hidden, tagType|5, tagType|6, tagType|7 are ignored: tag types, tagging levels and default-hidden items follow the fixed rule
