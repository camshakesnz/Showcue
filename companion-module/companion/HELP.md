## ShowCue

Controls **ShowCue** (cue player and lighting controller) and shows its live state on your buttons.

### Setup

1. In ShowCue, open **Settings**. Check **Allow the ShowCue Companion module to connect** is ticked (port 53001), and note the computer's address shown there.
2. Here, enter that address as **ShowCue computer**. If ShowCue runs on the same computer as Companion, leave it as `127.0.0.1`.
3. Running a backup machine? Put its address in **Backup computer**. Every command goes to both. While the backup is following the main it ignores commands except Panic and Stop, so nothing fires twice. If the main stops responding, this connection's feedback and variables come from the backup.

The module reads the show's cue lists, cues and button panel automatically. Dropdowns and presets update when you edit or open a different show.

### Presets

- **Transport:** GO (shows the standby cue), standby display, previous/next, pause, stop all, PANIC, show/edit mode toggle, save.
- **Status:** countdown of the running song or video (turns red for the last 15 s), running cue, last cue fired, standby notes, show/edit mode, connection, main/backup link.
- **Clear & lighting:** clear audio, video or both, blackout, release lights, DMX on/off.
- **Lighting programming:** Record (turns orange and says *UPDATE* while you're editing a cue), Update, Clear (yellow with a count while the programmer has values), Park / Unpark (orange while anything is parked), Blind, Locate, Grab from stage, select none / previous / next fixture, selection filters (odd, even, left, right, invert, back – plus more in the *Lighting: filter the selection* action), Full, Out, and a selection display.
- **Lighting groups:** select each group (yellow while it's the selection).
- **Lighting palettes:** apply each palette to the selected fixtures.
- **Enable / disable cues:** a toggle for each numbered cue (grey and *OFF* while disabled).
- **Button panel:** every button on ShowCue's button panel, in its colour, lit while it's on.
- **Cue lists:** GO each list, or put it on screen (when the show has more than one list).
- **Button-only cues:** cues GO skips, such as haze, house lights or a logo. Press to fire, press again to stop; lit while running.
- **Cues:** fire any cue. Green while it's running, yellow while it's on standby.

### Actions

GO (any list) · Standby next/previous or set to a cue · Cue fire/stop/toggle/GO · Press a panel button · Pause/resume · PANIC · Stop all · Clear audio/video · Cue list show/stop · Blackout · Release lights · DMX on/off · Cue enable/disable/toggle · Show/edit mode · Save · Lighting: Record, Update, Clear, select a group / fixtures by number / all / none / next / previous, set intensity, apply a palette, FX on/stop, Park/Unpark/Release, Blind, Locate, Grab from stage, grand master · Send any ShowCue command.

### Feedbacks

Cue running · Panel button lit · Paused · Blackout · DMX on · Show mode · Standby is a cue · Cue list on screen · Time left below N seconds · Connection · Backup reports MAIN LOST · Cue is disabled · Cue was the last one fired · Programmer has values · Fixtures are parked · Blind is on · Group is selected · A cue is being edited.

### Variables

`standby_number`, `standby_name`, `standby_notes`, `running_number`, `running_name`, `remaining` (`-1:23`), `remaining_s`, `elapsed`, `progress`, `running_count`, `list`, `paused`, `blackout`, `dmx`, `mode`, `show`, `link`, `role`, `connection`, `last_number`, `last_name`, `programmer_count`, `parked_count`, `blind`, `gm`, `selection_count`, `selection`, `editing_cue`, plus `button_N` / `button_N_label` for each panel button and `list_N_name` / `list_N_standby` for each cue list.
