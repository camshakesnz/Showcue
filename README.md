# ShowCue

ShowCue is a free cue player for live events, in the spirit of QLab, with a lighting controller built in. One cue list can run:

- **Audio:** songs, stings, and looping playlists, sent to named outputs and channels.
- **Video and stills:** up to 3 screens, with per-cue screen selection, crossfades and replace.
- **OSC:** to cue a lighting console, media server, mixer or anything else that listens.
- **Lighting:** patch fixtures from open-source libraries and program with a Programmer, palettes and an FX engine. Output goes over Art-Net or sACN.
- **Timelines:** cues placed on a song's waveform that fire at exact points in the track and stay in sync when you pause or scrub.

It also has:
- **Control:** multiple cue lists, a button panel, and full OSC remote control with live feedback for Bitfocus Companion and Stream Decks.
- **Main/backup:** a link that keeps a backup machine in step.
- **Safety:** a pre-show check, a media checker and converter, and autosave, crash recovery, backups and portable show bundles.

It runs on macOS and Windows.

---

## Contents

- [Install](#install)
- [Settings](#settings)
- [Cue types](#cue-types)
- [Cue lists](#cue-lists)
- [Linked cues (cue library)](#linked-cues-cue-library)
- [Running a show](#running-a-show)
- [Pre-show check](#pre-show-check)
- [Timeline (waveform editor)](#timeline-waveform-editor)
- [Video and stills](#video-and-stills)
- [Stage display](#stage-display)
- [Audio / video sync test](#audio--video-sync-test)
- [Fades between cues](#fades-between-cues)
- [Audio outputs](#audio-outputs)
- [Button panel](#button-panel)
- [Screens](#screens)
- [Lighting](#lighting)
- [Companion module](#companion-module)
- [Claude](#claude)
- [Remote control (OSC)](#remote-control-osc)
- [Feedback to Companion](#feedback-to-companion)
- [Main and backup machines](#main-and-backup-machines)
- [Edit station](#edit-station)
- [Show files: autosave, recovery, backups, bundles and templates](#show-files-autosave-recovery-backups-bundles-and-templates)
- [Media check and convert](#media-check-and-convert)
- [Reliability](#reliability)
- [Editing](#editing)
- [Video hardware notes](#video-hardware-notes)
- [Testing](#testing)
- [Licences](#licences)

---

## Install

**Pre-built:** download the latest `.dmg` (Mac) or installer (Windows) from the Releases page, if one has been published.

**From source:**

1. Install the LTS version of [Node.js](https://nodejs.org).
2. In this folder, run:

   ```
   npm install
   npm start            # run without building
   npm run dist:mac     # build a .dmg (Apple Silicon and Intel) into dist/
   npm run dist:win     # build a Windows installer (run on Windows)
   ```

A GitHub Actions workflow builds both platforms when you push a `v*` tag.

**Mac:** the build is ad-hoc signed, not notarised. The first time you open it, right-click the app and choose **Open**. When ShowCue first sends or receives network traffic, macOS asks about **incoming connections** and **local network** access. Allow both, or OSC and DMX won't work.

## Settings

Open **Show › Settings & Outputs** (Cmd/Ctrl+,). Settings are in tabs: **General**, **Audio**, **Video**, **Lighting**, **Control & OSC** and **Main & backup**; it reopens on the tab you used last. Some settings are saved in the show file and travel with it. Others belong to the machine and are kept on each computer.

| Setting | Saved in | What it does |
|---|---|---|
| Audio outputs | Names in the show, devices per machine | Named outputs mapped to an interface and channels. See [Audio outputs](#audio-outputs). |
| Video screens | Machine | Up to 3 video outputs, each with a name and a display or Blackmagic DeckLink / UltraStudio output. **Open** starts it; **Identify** shows each screen's number and name. Open screens reopen at launch. |
| OSC destinations | Show | Name, IP address and port of each device that OSC cues send to. |
| OSC in | Machine | The port ShowCue listens on (default 53000). Settings shows this machine's IP address. |
| Lighting output | Machine | Art-Net and sACN universes, the network interface, and the master DMX on/off switch. See [Lighting output](#lighting-output). |
| Main / backup | Machine | Whether this is the backup machine, and on the main, which backup computers to keep in step. See [Main and backup](#main-and-backup-machines). |
| Show files | Machine | How often to autosave. |
| Feedback to Companion | Machine | Where to send ShowCue's state. See [Feedback to Companion](#feedback-to-companion). |
| GO guard, panic fade | Show | Ignores a second GO within a short time, and sets the panic fade-out time. |

## Cue types

| Type | Does |
|---|---|
| **Audio** | Plays a file with level, fade in and out, trim, loop, and output choice. **Playlist** mode plays every track in a folder: in name order or **shuffled** (a new order every time and on every loop, never the same song twice in a row), with an optional **crossfade between tracks**. Right-click it in Active cues for **Next track** (or OSC `/cue/<n>/next`). Active cues shows the song that's playing. |
| **Video** | Plays a video or shows a still on the chosen screens. Options: fit, fades, loop, hold last frame, a "show for" time on stills, replace, and where the sound goes. |
| **OSC** | Sends a message to one of the OSC destinations. |
| **Light** | Recalls a lighting look from the built-in lighting controller. |
| **Timeline group** | A song or video with cues inside it, each fired at a set time in the track. |
| **Fade** | Fades another cue's level (or a video's opacity), and can stop it at the end. |
| **Stop** | Stops one cue, all audio, all video and slides, or everything, with an optional fade. |
| **Memo** | A note in the list. It does nothing when fired. |

Every cue has a number, name, colour, notes and pre-wait. It also has an **After this cue** setting: *Wait for GO*, *Auto-continue* (the next cue starts at the same time) or *Auto-follow* (the next cue starts when this one ends).

**Button only:** GO skips the cue, so it can be fired only from the button panel, OSC or by clicking. Use it for things that happen outside the running order, such as a hazer, house lights or a holding slide.

## Cue lists

A show can have several cue lists, shown as tabs above the cue list. Each list has its own standby cue. GO runs the list on screen.

- **Typical use:** keep the running order in **Main**, and put things that happen outside it in their own lists, such as haze, house lights or walk-in and interval music. Fire those from the button panel or Companion without losing your place.
- **Managing lists:** **+ List** adds one, double-clicking a tab renames it, and ✕ deletes the list on screen. Cmd/Ctrl+1…9 switches lists.
- **Moving cues:** the inspector's **Cue list** menu moves a cue to another list.
- **Remote control:** cue numbers work across all lists, so `/cue/HZON/start` finds a cue wherever it is. `/list/<name>/go` runs the standby cue of any list.

## Linked cues (cue library)

Use a linked cue when the same cue appears more than once, like walk-in music at the start and after interval, a bow look, or a song with its lighting timeline. Edit any use and every use changes.

- **What's shared:** the content. That's the media file, levels, fades, trims, outputs, the light cue's lighting, OSC messages, and a group's whole timeline.
- **What each use keeps for itself:** cue number, pre-wait, after-this-cue (auto-continue / follow), notes, colour, disabled and button-only. So cue 3 and cue 47 can use the same look with different timing. Cues inside a linked group keep their own numbers too.
- **Making one:**
  - Right-click a cue › **Add to cue library (make linked)**.
  - **Duplicate as linked** (Cmd/Ctrl+Shift+D) adds another use straight away.
  - **Paste as linked** pastes a copied cue as another use, in any cue list. Plain Duplicate and Paste still make a separate cue. Cut and paste moves a linked cue and keeps its link.
- **Seeing it:** linked cues show a 🔗 **L1**, **L2**… badge in the cue list. The inspector says how many times the cue is used and where, with **Go to next use** and **Unlink this cue**. When an edit changes other uses, a short message says so.
- **Cue library** (🔗 Library… button, **Show › Cue Library…**, Cmd/Ctrl+L): every library cue with where it's used. Add a use after the selected cue, jump between uses, or remove an entry from the library. Removing an entry leaves its cues in place as separate cues. Entries stay in the library even when no list uses them, so you can keep a set of standard cues to drop in.
- **Unlink this cue** makes one use separate again. Undo works across all uses.
- Light cues edited with **Edit in programmer › Update** change every use as well. To change only one, unlink it first.

## Running a show

| Key | Does |
|---|---|
| Space | GO |
| Esc | Panic: fades everything out. Press twice to stop immediately. While it fades, the PANIC button counts down and fills, a red banner shows across the top, and each fading cue in Active cues is marked **fading out**. |
| P | Pause or resume everything |
| ↑ / ↓ | Move the standby cue (Show mode) |
| [ / ] | Move the standby cue, in either mode |
| Return | Make the selected cue the standby cue |
| Cmd/Ctrl+E | Switch between Edit and Show mode. Show mode hides the editing tools and locks the list. |
| Cmd/Ctrl+. | Stop everything |
| Cmd/Ctrl+B | Open the button panel |
| Cmd/Ctrl+K | Pre-show check |
| Cmd/Ctrl+1…9 | Switch cue list |

**Standby follows selection** (on by default): clicking a cue makes it the standby cue. Turn it off with the chip at the right of the cue list tabs, in **Show › Standby Follows Selection**, or in **Settings › General**. Then clicking only selects a cue, so you can look ahead or fix a cue without losing your place: GO still fires the standby cue. Press **Return** (or right-click › **Set as standby**) to make the selected cue standby, for example to jump ahead when the show is ahead of you. The standby cue has the green ▶ and a green tint, and the selected cue is blue. The setting is saved with the show.

The **STANDBY** box shows the next cue and its notes, so you can use the notes for reminders. A long name shrinks to fit, then wraps onto two lines, and long notes scroll. Drag the bar under the top area to make it taller; the name grows with it, which is handy for reading from a distance. The **RUNNING** box counts down the current track.

Timeline groups open and close with their arrow in both modes, so in Show mode you can see what's inside a song.

**Active cues** shows each running cue with its kind (AUDIO, VIDEO, STILL, LIGHT, TIMELINE…) and where it's going: its audio output or screens.

**Monitor** (beside the active cues; the **Monitor** button shows and hides it):
- A small picture of each video screen, with meters for the sound of the video on it.
- A level meter for every audio output (left and right, −60 to 0 dB, with a peak hold that turns red at 0 dB).
- It only runs while you can see it: Cues tab, window visible, panel open. Meters update about 15 times a second, and pictures about 3 times a second at thumbnail size, so it costs very little. Right-click it to turn the pictures off if you want it even lighter.

ShowCue asks before quitting while cues are running or in Show mode. Reload is disabled in the window, because reloading would stop the show.

## Pre-show check

**Show › Pre-show Check** (Cmd/Ctrl+K, or the **✓ Check** pill) checks everything that can go wrong before doors open. It lists each check as a problem, a warning or OK, with a button to fix it where possible.

- **Show file:** saved, with no unsaved changes.
- **Media:** every file is found, and every file actually decodes on this computer.
- **Audio:** each output's interface is connected and has the channels it's mapped to. It warns if an output follows the system default, which can change when headphones are plugged in.
- **Screens:** every screen used by cues is switched on, has its display connected, and is open.
- **Lighting:** DMX is on, the chosen network interface is present, and there are no send errors.
- **OSC:** every destination used by a cue has an address and answers a ping. Companion input is listening.
- **Cue list:** no duplicate cue numbers, no fade or stop cues or buttons pointing at cues that don't exist, and no media cues without a file.
- **Main/backup:** the link is up, and both machines have the same show.
- **Computer:** on mains power, sleep is blocked, and there's free disk space. It also reminds you to switch off notifications and updates.

## Timeline (waveform editor)

Select an audio cue, a video cue or a timeline group, and the timeline under the cue list shows its waveform. Each cue inside a group appears as a marker at the time it fires. The **Timeline** button in the top bar shows or hides it.

| Do this | To |
|---|---|
| Drag a marker | Move the cue. It snaps to 0.1 s; hold Alt for 0.01 s. |
| Click a marker | Select that cue and edit it in the inspector |
| Double-click, **M** or **+ Cue here** | Add a cue at that point. After a light cue this adds a light cue, otherwise an OSC cue numbered between its neighbours (e.g. `12.5`). |
| `,` / `.` | Nudge the selected cue 0.1 s earlier or later. Shift = 1 s, Alt = 0.01 s. |
| Click the waveform, then **▶ Play from cursor** (or Enter) | Rehearse from that point. With **Chase lighting** on, the stage first jumps to the look it should have at that point. |
| Click the ruler while playing | Jump to that point |
| **T** while playing | Move the selected cue to the playhead, to time cues by ear |
| Drag the orange handles | Trim the start or end of the track |
| Cmd/Ctrl + scroll, or − / + / Fit | Zoom |

- **Timing:** cues in a timeline follow the media clock, so they stay in sync through pauses and seeks.
- **Fire when the track ends:** sets a cue to fire on the track's actual end, whatever its length.
- **Show mode:** the timeline follows whichever track is running, and markers can't be dragged.
- **Add cues to this song…:** turns a plain audio cue into a timeline group.

**Undo and redo** (Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z) work for every edit, including timeline drags.

## Video and stills

- **Screens:** each video or still cue has tick boxes for the screens it goes to.
- **Replace** (on by default): the new cue crossfades out whatever is on those screens, using its fade-in time. Anything also up on other screens stays there. Without Replace, the new cue layers on top.
- **Stills** stay up until they're replaced, stopped, or their "Show for" time runs out.
- **Videos** clear when they finish, unless **Loop** or **Hold last frame** is on.
- **Clearing:** use a **Stop** cue set to *All video & slides*, the **Clear video** action, or `/action/clear-video`.
- **Video sound:** each video cue chooses an audio output under **Sound to**. The sound plays from the lowest-numbered screen the cue is on.
- **Holding slide or logo:** make a still cue, tick **Button only**, and give it a *Fire / stop (toggle)* button.

## Stage display

A screen for backstage: stage manager, band, presenters, the green room.

- **What it shows:** the time of day; **Now**, with a big count-down (amber under 30 s, red under 10 s), the count-up and a progress bar; everything **Running**, with its kind, where it's going and both timers; **Next**, with the cue's notes; pictures of the video screens (**On screen**); and your **message**.
- **Where:** turn it on in **Settings › Control & OSC › Stage display**. It's a web page, so any phone, tablet or computer on the show network can open the address shown there (e.g. `http://192.168.1.20:53080/`). On a phone held upright it becomes one scrolling column. It can also go full screen on a display attached to this computer (same section). It can't control anything. The first time, macOS may ask whether ShowCue may accept incoming connections: allow it.
- **Messages:** the **Stage** button beside Active cues sends a message (typed, or a preset like *Hold please*, *5 minutes*, *Places please*), optionally flashing. From Companion or anything else, use OSC `/stage/message "text"` (add `1` to flash it) and `/stage/clear`.
- **Light on the computer:** about four small updates a second, and the screen pictures (twice a second, small) only while someone has it open. Add `?screens=0` to the address to leave the pictures out, or turn them off in Settings.
- **Connection:** if the network drops, the page says so and reconnects by itself.

## Audio / video sync test

**Settings › Video › Audio / video sync test** lines up the projector and the PA.

- **What you get:** the chosen screens show a looping countdown, film-leader style, with a hand sweeping once a second, a milliseconds-to-zero readout, and a full-screen **white flash at zero**. The chosen audio outputs play a **1 kHz beep** at the same instant, with a short quieter pip on each count.
- **Timing:** both run from the same clock. The beep is sent early by the audio interface's own reported delay, so it leaves the interface on the beat. Any gap you then see and hear comes from the projector, screen processing or the speaker system (or your distance from the speakers, about 3 ms per metre).
- **Options:** flash every 2–10 s, beep level (it asks before anything louder than −6 dB), and the pips on or off. Change a setting while it runs and it restarts with the new one.
- **Stopping:** it keeps running while you walk out to the room. Stop it with the button, the red **Sync test running** pill at the top, Stop all or PANIC. It also shows in the monitor, and works on DeckLink outputs too.

## Fades between cues

- **Background music by vibe:** put tracks in folders (Pre-show, Interval, Post-show…) and make a shuffled, looping Playlist cue for each folder with a few seconds' crossfade between tracks. Set **When this starts › Fade out other audio on this output**, and each vibe crossfades into the next.
- **Audio:** every audio cue has **Fade in** and **Fade out at end**. **When this starts** can fade out the audio already playing, either **on this output** or **all audio**, over a time you set. Give the new cue a fade-in as well (e.g. both 3 s) for a crossfade from one track to the next. Cues inside the same timeline group are never faded by each other.
- **Video and stills:** **Transition from what's on these screens** chooses what happens to whatever is already showing on those screens (picture and sound):
  - **Crossfade** (the default): the old one fades out while this fades in, over the fade-in time.
  - **Fade through black:** the old one fades to black over the fade-in time, then this fades in over the same time.
  - **Cut:** instant.
  - **None:** layer on top; the old one keeps going underneath.
- **Video fade-out:** **Fade out at end** fades the picture and sound out over the last seconds of a video. With **Hold last frame**, only the sound fades.
- **Any time:** a **Fade** cue fades a running cue's level (and a video's picture) to a new level, or out and stop. **Stop all**, **PANIC** and the clear actions fade too.

## Audio outputs

A show has named audio outputs, such as *Main*, *Video sound*, *Stings* or *Foldback*. A new show starts with just **Main**.

- **Choosing an output:** each audio cue picks an **Audio output**, and each video cue picks where its sound goes. A cue with no choice uses Main.
- **Mapping:** on each machine, map every output to an audio interface and either a **channel pair** or **one mono channel**. **Test** plays a tone there.
- **Where it's saved:** the names are saved in the show and the device mapping is saved per machine. The same show file works on computers with different interfaces.

## Button panel

**Show › Button Panel** (Cmd/Ctrl+B) opens a small window of big buttons. It can float on top of other windows, sit on a touch screen, or go beside the cue list. Set it up in **Show › Edit Buttons…**. **Add starter set** adds GO, Clear audio, Clear video, Panic, Blackout, Release lights, DMX on/off and Pause.

| Action | Notes |
|---|---|
| Fire a cue / Fire or stop (toggle) / Stop a cue | By cue number. The button lights up while that cue is running. |
| GO, Standby next, Standby previous | Same as the keys |
| Clear audio / Clear video & slides / Clear both | Optional fade time |
| Pause / resume all, Panic | |
| Lights: blackout, release to defaults, DMX output on/off | Blackout and DMX light up while active |

Set the number of columns, and give each button a label and colour. With the panel focused, keys 1–9 press the first nine buttons. Every button can also be pressed remotely with `/button/N`.

## Screens

The tabs along the top are **Cues**, **Audio**, **Video** and **Lighting**. Lighting has three sections, shown beside it when it's open: **Programmer**, **Palettes & FX** and **Patch**. It goes back to the section you used last. Space is GO on every tab.

- **Audio:** every audio file the show uses, with the cues that use it (click one to jump to it), length, format (codec, sample rate, bit depth, channels), file size and whether it plays on this computer. ▶ listens to a file through the output you pick at the bottom, kept separate from the show's outputs; it asks first if cues are running. **Finder/Explorer** shows the file, **Replace…** swaps it in every cue that uses it, and **Convert** fixes a file that can't play. **Check all files** tests them all.
- **Video:** the same for video and stills, with resolution, codec, frame rate, transparency and audio. Click a file to preview it on the right; the preview stays on this screen and never goes to the output screens.

## Lighting

ShowCue can run the lights itself over Art-Net or sACN. You patch fixtures, build looks in the Programmer, save palettes, and record light cues. Light cues go in the cue list or inside a timeline, where they sit on the waveform like any other cue. To drive an external console instead, use OSC cues; you can also mix the two.

### Patch

- **Add fixtures…** searches the bundled libraries:
  - [QLC+](https://github.com/mcallegari/qlcplus): about 1,780 fixtures.
  - [Open Fixture Library](https://github.com/OpenLightingProject/open-fixture-library): about 650 fixtures.
  - Generic dimmer, RGB, RGBW, RGBA, RGBWA+UV and hazer profiles.
- **Addressing:** choose the mode, quantity, first fixture number, universe and address. The next free address is filled in for you.
- **Import fixture file…** reads QLC+ `.qxf`, Open Fixture Library `.json` and GDTF `.gdtf` files.
- **Custom profiles:** **New custom profile…**, or **Edit a copy of this profile** on a patched fixture, opens the profile editor. For each channel you set its name, function, 16-bit fine channel, default value, and labelled ranges such as wheel slots and shutter states.
- **Groups:** create them from the selection, add to them, remove from them and reorder them. A group's order is the order effects run across its fixtures.
- **Per fixture:** invert pan or tilt, and mark it **Independent** (see below).
- **Position limits:** for moving lights, set how far pan and tilt may go, in degrees either side of centre (**Low = now** / **High = now** take the fixture's current position). Cues, FX and the programmer can't take it past them, so beams stay out of the audience's faces. Select several movers to set them all at once.
- **List or Grid:** **Grid** shows each universe as 512 channels with every fixture drawn where it's patched (number and name), coloured by fixture type. Channels patched twice show red. Click a fixture to select it; right-click an empty channel to move the selected fixtures there.
- **Checks:** the fixture list highlights address conflicts, and a DMX monitor shows every channel live.
- **Portability:** patched profiles are saved inside the show file, so the show opens on any machine.

To refresh the bundled libraries, run `node tools/update-fixture-library.js`.

### Programmer

- **Stage plot:** works like a console. Each click adds a fixture to the selection (click again to take it out), and dragging a box adds everything inside it (Alt-drag takes them out). Double-click a fixture to select just that one. **Arrange plot** lays them out like the rig. Group buttons select whole groups (shift-click adds); after three rows they scroll. ◀ ▶ (or `[` `]`) step through a group one fixture at a time.
- **What the rig is doing:** each fixture on the plot is filled with the colour it's outputting. The ring round it shows its intensity, and its name and level (%) sit underneath. Moving lights show a line for pan and tilt. A yellow outer ring means selected, and a red edge means the fixture is in the programmer. **Names** turns the labels off for a crowded plot.
- **Intensity, Colour, Position, Beam and Raw tabs:**
  - Colour: picks and swatches convert automatically for RGB(W/A), CMY, hue/saturation and colour-wheel fixtures.
  - Position: a pan/tilt pad, with fan pan and fan tilt.
  - Beam: gobo, prism and shutter slots, plus focus, zoom, iris and frost.
- **FX tab:** effects run on the selection in the order you selected it. **Speed** (BPM), **Size**, **Spread**, **Wings**, **Fan over** and **Blocks** are sliders with a number box for an exact value, and **Tap** sets the speed from the beat. They change the FX running in the programmer straight away, without a jump, and are recorded with the cue. Greyed values are the FX's own; ↺ goes back to them.
- **Locate (L)** brings the selection to full, open white and centred.
- **Clear (C)** works like a console: the first press clears the selection and keeps the programmer; the next press, or a double-click, clears the programmer. Each clear is written to the log with what triggered it.
- **Blind** lets you edit without changing the stage (see below).
- **Grand master** and **Blackout**.
- **Record cue (R):** choose where it goes:
  - a **new cue** in any cue list, after the selected cue or at the start or end;
  - **in the timeline** at the cursor or playhead;
  - **update** any existing light cue, merging the programmer in or replacing it;
  - the **Looks library**, to reuse.
- **Record palette:** saves the programmer's values as a palette.

Recording stores values by **group** wherever a whole group has the same values, so cues follow you when you re-patch or change a group.

**Looks library:** stored looks appear as tiles in the **Looks** column on the Palettes & FX page. Click one to add it to the programmer (on top of what's there). Right-click for **Add to the cue list**, **Update** (merge or replace from the programmer), **Rename** and **Delete**. A light cue's inspector has **Save to Looks library**. Cues made from a look are copies, so changing the look later doesn't change them. Cues can also be copied and pasted.

### Auto-create groups & palettes

Once fixtures are patched, **Auto-create groups & palettes…** (on the Patch or Palettes tab) builds a starting kit:

- **Groups:** all of each fixture type; odd/even and left/right halves for types with 4 or more fixtures (left and right come from the stage plot); all movers.
- **Intensity:** Off, 25%, 50%, 75% and Full.
- **Colour:** 16 common colours, from Red to Cool White, each converted for every fixture type. Colour-wheel fixtures get the nearest slot on the wheel.
- **Beam:** Narrow, Mid and Wide, set the right way round for each fixture's zoom direction. Also Open, which takes out the gobo, prism and frost.
- **Position:** Centre.
- **FX library:** the built-in effects.

Run it again after re-patching. It updates the palettes it made itself, and it never duplicates groups or touches palettes you recorded.

### Palettes & FX

- **Building looks on one page:** the right-hand side of the Palettes & FX tab has the **groups** as tiles, an **intensity** fader, the FX speed controls, and **Record cue**, **Record palette**, **Locate**, **Clear** and **Blind**. Select a group, click the palettes you want, set the level, then Record cue. You stay on the page to build the next look, and new cues go after the one you just recorded. R, L and C work here too.
- **Palette types:** Intensity, Colour, Position, Beam, plus Presets that hold every attribute.
- **Cues reference palettes:** updating a palette updates every cue that uses it, live on stage.
- **Colour palettes** keep a colour, so a fixture that wasn't in the palette when it was recorded still gets the right colour, converted for its type.
- **Per fixture type:** open a palette (turn on **Edit**, or Alt-click it), then click **Edit** next to a type under **Per fixture type**. Its fixtures load into the Programmer. Adjust them by eye, then click **Save for this fixture type** or **Save for selected fixtures only**. **Reset** goes back to the automatic conversion.
- **FX:**
  - Intensity: pulse, wave, chase, sparkle, flash, flicker.
  - Position paths: circle, oval, figure 8, square, triangle, diagonal sweep, pan sweep, tilt sweep, ballyhoo, fan sweep. The shape moves around wherever the fixture is pointing (from the programmer, or the cue on stage), so position the lights first. **Pan swing** and **Tilt swing** (%) shrink each axis, and the FX controls show the actual swing in degrees, e.g. tilt 40% keeps a circle from dipping into the audience.
  - Colour: rainbow, chase. The colours are swatches in the FX editor: click one to change it, ✕ to remove, **+ Colour** to add one from your colour palettes or any colour. To use different colours in one cue only, change them in the FX controls while the effect runs in the programmer; they're recorded with that cue and the FX itself stays as it was.
  - Beam: zoom breathe.
  - Each effect has speed (BPM), size, spread, wings and direction, set with sliders or typed numbers. Edit an FX in the library and every cue using it follows, live on stage.
- **Fanning** works like MA and Onyx. Fixtures are taken in selection order, and only the ones the effect can move count: a circle on pars and movers spaces just the movers.
  - **Spread** 360° spaces the fixtures evenly over one cycle (4 fixtures sit at 0°, 90°, 180° and 270°); 0° moves them together; 180° puts alternate fixtures opposite.
  - **Fan over N** repeats the pattern every N fixtures: 8 fixtures fanned over 4 are two sets of 0°/90°/180°/270°.
  - **Blocks N** moves N neighbouring fixtures together as one step.
  - **Wings** mirrors the pattern out from the centre.

### Light cues

**Adjusting an existing cue:**
1. Right-click the light cue › **Edit in programmer…** (or **Load into programmer** in its inspector). Its values and FX go into the programmer.
2. Adjust anything: palettes, levels, FX speed.
3. Click **Update “cue”** in the record bar. It merges your changes into that cue and leaves the rest of it alone; right-click the button to **replace** the cue instead. **Record** also offers to update the same cue.

Clearing the programmer stops editing the cue. Fire the cue first to see the change in context; the programmer sits on top of what's on stage. Use **Blind** to adjust without the audience seeing.

**Park (holding face light up while you program):** select fixtures and click **Park…** (Programmer or Palettes & FX), set a level and click **Park selected**. Parked fixtures stay at that level on the rig whatever the cues, FX and programmer do, so you can program the face light into your blue-outs during rehearsal without the dancers going dark. Only the rig output changes: cues keep and play their own values, and recording, Update and Grab from stage ignore the park. While anything is parked, an amber **PARKED** banner shows across the top with **Release all**, the button reads **Parked (n)…**, and parked fixtures have an amber square on the plot. Going into Show mode offers to release them, and the Pre-show check flags them. Parking isn't saved with the show. Grand Master and Blackout still apply. Companion: OSC `/action/park-release`, or the **Lights: release parked fixtures** button action.

**Which palettes a cue uses:** the cue list's Target column starts with the palettes a light cue uses (e.g. "Pink, DS Centre — 3 groups · 2s"). The light cue inspector lists them as chips; click one to open that palette. A palette's editor lists every cue that uses it; click a cue number to jump to it.

**Grab from stage:** select fixtures and click **Grab from stage** (just **Grab** on Palettes & FX). It copies what they're doing right now into the programmer, including values tracking in from earlier cues and any FX they're running, so you can tweak what you see and record it into a new cue or update one.

- **Fade:** set one fade time, or separate times for intensity, colour, position and beam.
- **Tracking:** values stay until a later cue changes them.
- **Block:** everything not in the cue returns to its default (independents excepted).
- **Stop earlier FX:** stops effects still running from earlier cues.
- **Rehearsing in a timeline:** when you jump or start part-way through, every earlier light cue is replayed instantly, so the stage matches that point in the track.

### Independents (hazers, house lights, practicals)

Tick **Independent** on a fixture in the Patch tab. Block cues and Release leave it alone. Put its on and off looks in **Button only** light cues, and fire them from the button panel or from Companion with `/cue/<number>/start`.

### Blind and DMX output

- **Blind:** the stage plot shows what you're programming while the rig keeps playing the cues.
- **DMX: LIVE / OFF** in the Programmer switches this computer's output on or off. When it's off, the rig holds its last values.

### Lighting output

In **Settings › Lighting**:

- **Send DMX from this computer:** off by default on each machine. Turn it on once you're on the lighting network.
- **Network interface:** choose the network adapter to send from.
- **Outputs:** add one row per universe:
  - Art-Net: subnet broadcast, 255.255.255.255, or a unicast IP. The port-address uses Net/Sub-net/Universe; 0 is the first universe.
  - sACN (E1.31): multicast or a unicast IP.
- Output runs at 40 Hz with 16-bit channel support.
- A machine in backup mode never sends DMX.

## Companion module

The easiest way to control ShowCue from a Stream Deck is the **ShowCue module for Bitfocus Companion**, in `companion-module/`. It needs Companion 4.3 or newer.

1. **Install:** in Companion, open **Modules**, choose **Import module package**, and pick `showcue-<version>.tgz`. The file is built by `npm run package` in `companion-module/`, or by the GitHub Actions build.
2. **Connect:** add a **ShowCue** connection and enter the ShowCue computer's IP address, shown in ShowCue's Settings. If you have a backup machine, add its address too.
3. **Set up keys:** drag presets onto your buttons.

What the module gives you:

- **Automatic setup:** it reads the show itself. Cue lists, cues and the button panel appear in its dropdowns and presets, and update when you edit or open another show.
- **Presets:**
  - GO with the standby cue on the key, standby next/previous, pause, stop and PANIC.
  - A countdown that turns red for the last 15 s, and a standby notes display.
  - Clear audio and video, blackout, release lights, and DMX on/off.
  - Every button-panel button, in its own colour and lit while it's on.
  - GO for each cue list.
  - Button-only cues as toggles.
  - Every cue, green while it's running and yellow on standby.
- **Feedback and variables:** all the values listed under [Feedback to Companion](#feedback-to-companion), with no custom variables to create.
- **Main and backup:** commands go to both machines, and the backup ignores them while it's following the main. If the main drops out, feedback comes from the backup.

ShowCue listens for the module on **TCP port 53001**, which you can change in Settings. The protocol is newline-delimited JSON: the module sends `{"cmd":"osc","address":"/go","args":[]}` using the same addresses as OSC in. ShowCue replies with `hello`, `show` (lists, cues and buttons) and `state` messages.

## Claude

Claude (Claude Code or Claude Desktop on the same computer) can read the open show and propose changes while ShowCue runs – no restart.

- **Turn it on:** Settings › Control › Claude › *Let Claude connect*. It listens on `127.0.0.1` only (port 53020), with an access token, so nothing else on the network can reach it.
- **Claude Code:** press *Copy command* and paste it in Terminal (`claude mcp add --transport http showcue http://127.0.0.1:53020/mcp --header "Authorization: Bearer …"`).
- **Claude Desktop:** press *Copy config*, add it to `claude_desktop_config.json` (Settings › Developer › Edit Config) and restart Claude. It runs a small bridge using ShowCue's own program, which reads the token from ShowCue's settings.
- **Read:** the show and its lists, every cue's fields, what's running / standby / the last cue / the live look, the lighting patch (fixtures, groups, palettes, FX), media files in the show folder, and the log.
- **Edit:** add, change, move, delete, enable/disable cues and record light cue looks (fixtures or groups with intensity, colour, palettes, raw attributes). Several changes can come as one batch.
- **Safety:** edits only work in **edit mode** with **Allow Claude to edit** on (the Claude pill in the top bar, or Settings). That switch turns itself off whenever ShowCue starts or opens a show. Every change shows a card – Claude wants to change the show – listing exactly what it does; nothing happens until you press **Commit** (Reject, Esc, or 2 minutes without an answer rejects it). A committed change is one Undo step, logged as `Claude: …`, and isn't saved until you save. Claude has no tool to fire, stop or GO cues.

## Remote control (OSC)

ShowCue listens for OSC over UDP on the **OSC in** port (default 53000). In Bitfocus Companion, use the *Generic OSC* module pointed at this machine's IP address.

| Address | Does |
|---|---|
| `/go` | GO |
| `/panic` | Fade everything out (send twice to stop immediately) |
| `/stop` | Stop everything now |
| `/pause`, `/resume`, `/togglepause` | Pause or resume |
| `/playhead/next`, `/playhead/previous` | Move the standby cue |
| `/playhead/<n>` | Set the standby cue to cue *n* |
| `/cue/<n>/go` | Set the standby cue to *n* and GO |
| `/cue/<n>/start` | Fire cue *n* without moving the standby cue |
| `/cue/<n>/stop` | Stop cue *n* |
| `/cue/<n>/next` | Playlist cue *n*: skip to the next track (crossfading if it's set to) |
| `/cue/<n>/toggle` | Stop cue *n* if it's running, otherwise fire it (optional fade argument) |
| `/button/<N>` | Press button *N* on the button panel |
| `/action/clear-audio`, `/action/clear-video`, `/action/clear-all` | Clear audio, video and slides, or both. An optional number argument sets the fade in seconds. |
| `/action/pause`, `/action/panic` | Pause/resume all; panic |
| `/action/blackout`, `/action/blackout/on`, `/action/blackout/off` | Lighting blackout: toggle, on, off |
| `/action/release-lights` | Release lighting to defaults |
| `/action/dmx/on`, `/action/dmx/off` | This machine's DMX output on or off |
| `/stage/message "text"` | Show a message on the stage display (add `1` to flash it) |
| `/stage/clear` | Clear the stage display message |
| `/list/<name or number>/go` | GO the standby cue of that cue list |
| `/list/<name>/select` | Show that list |
| `/list/<name>/stop` | Stop the cues from that list |
| `/list/<name>/playhead/next`, `/list/<name>/playhead/previous` | Move that list's standby |

QLab-style addresses beginning `/workspace/<id>/` are also accepted. **Help › OSC** in the app shows the same list.

### Sending OSC to a lighting console

Add the console as an **OSC destination**, then use OSC cues. For example, on a Hog 4 (OSC input port 7001), send `/hog/playback/go/0` with the cue number as a string argument, such as `"1.5"` for list 1 cue 5. Any device that accepts OSC can be cued the same way.

## Feedback to Companion

ShowCue can send its state back to Companion, so Stream Deck keys show the standby cue, a countdown and which buttons are on. With the [Companion module](#companion-module) this is automatic. Without it, set it up in **Settings › Feedback to Companion**.

**Companion variables mode:**
- **Where it sends:** Companion's OSC listener (Settings › Protocols › OSC, port 12321).
- **What it sets:** custom variables. Create the ones you want in Companion first (Variables › Custom variables), then use them on keys, such as `$(custom:showcue_remaining)`. **Copy variable names** in ShowCue puts the full list on the clipboard.

**Plain OSC mode** sends `/showcue/<name>` with a text value to any other receiver.

| Variable (with the default `showcue_` prefix) | Value |
|---|---|
| `standby_number`, `standby_name`, `standby_notes` | The standby cue |
| `running_number`, `running_name` | What's playing |
| `remaining`, `remaining_s`, `elapsed`, `progress` | Countdown (e.g. `-1:23`), whole seconds left, time played, percent done |
| `running_count`, `list`, `mode`, `show` | Number of running cues, the list on screen, `show` or `edit`, the show's title |
| `paused`, `blackout`, `dmx` | `1` or `0` |
| `button_1`, `button_2`… | `1` while that button-panel button is lit |
| `list_1_standby`, `list_2_standby`… | Each cue list's standby cue |
| `link` | Main/backup status |

Values are sent when they change, and all of them every 5 s. Turn feedback on for the main machine only, or give the backup a different prefix.

## Main and backup machines

Run the same show on two computers. Open both from a show bundle so the media paths match.

1. On the backup, open **Settings › Main / backup** and tick **This is the backup machine**.
2. On the main, enter the backup's IP address. Both machines must use the same link port (default 53010, UDP and TCP).

Once linked:

- **Mirroring:** the main sends every GO, stop, pause, standby move, clear and timeline jump to the backup the moment it happens. It also sends a heartbeat five times a second with what's playing and where.
- **Staying in step:** the backup corrects drift over 150 ms. It starts anything it missed, at the right point, and stops anything the main isn't playing. A backup started part-way through a song catches up.
- **Output:** only the main sends OSC and DMX.
- **Backup controls:** while the main is there, the backup ignores its own keyboard, buttons and Companion, except Panic and Stop. That means Companion can safely send every button to both machines.
- **Show changes:** if the backup's show differs from the main's, its banner says so. Click **Get the show from the main** on the backup, or the **Backup** pill on the main, to copy the main's show across. The backup loads it once nothing is playing, using its own copies of the media.
- **If the main fails:** the backup shows a flashing **MAIN LOST** banner. Click **Take over** to make it send OSC and DMX and respond to controls. You can also set it to take over automatically.
- **Status:** the top bar shows the link state on both machines, and the pre-show check reports it.

## Edit station

A second computer can build cues while the main runs the show (rehearsals, tech weeks). Use a **wired** network – media is copied between them.

- **Main:** Settings › Main / backup › *Accept changes from an edit station* (optionally list the station's IP address).
- **Station:** tick *This is an edit station* and enter the main's IP address. The station sends no OSC or DMX.
- **On the station**, click the EDIT STATION pill: *Get show from main* (into the station's own show file), *Copy media from main* (the show's media goes next to it), then edit as usual. *Send changes* copies any new media into the main's show folder (`Media/`), checked by size and checksum, then sends the changes.
- **On the main**, a *Pull changes (N)* pill appears. It lists every change. Nothing changes until you press *Apply ticked changes*, and one Undo takes them back out.
  - **Conflicts.** If a field was changed on both machines, the main keeps its own value and shows the station's beside it. Tick it to use the station's value instead.
  - **Running cues.** A change to a cue that is running (or on standby in show mode) waits and goes in when that cue has finished.

## Show files: autosave, recovery, backups, bundles and templates

- **Saving:** a show is written to a temporary file, flushed to disk and then swapped in. A crash or power cut during a save can't leave a half-written show.
- **Backups:** every save over an existing show keeps the previous version in a **ShowCue Backups** folder next to it, keeping the newest 30. **File › Restore from Backup…** opens one as unsaved changes.
- **Autosave:** the show file is saved every minute while you edit. You can change this in Settings, or set 0 to turn it off. Autosave waits while cues are running or in Show mode, and makes at most one backup every 10 minutes.
- **Crash recovery:**
  - **Recovery copy:** every 15 s, unsaved changes are kept in a recovery copy, including for a show that's never been saved.
  - **After an unexpected close:** ShowCue offers to recover them at the next start. Use **File › Recover Unsaved Changes…** to see them again.
  - **After a window error:** if the window itself has an error, ShowCue restarts it and puts your work straight back.
- **Reopening:** ShowCue reopens the last show and its video screens at launch.
- **Show bundle (File › Export Show Bundle…):** copies the show and every audio, video, image and playlist file into one folder:
  - `Show.showcue`
  - `Media/Audio`
  - `Media/Video`
  - `Media/Images`
  - `Media/Playlists`

  Files with the same name from different places are kept apart. ShowCue checks there's enough disk space first. Copy the folder to the backup machine or a USB drive and open the show there; every file is found automatically.
- **Templates:**
  - **Saving (File › Save as Template…):** keeps a show's setup: audio outputs, OSC destinations, the button panel, cue list names, and the lighting patch, groups, palettes and FX. Cues are optional.
  - **Using (File › New Show from Template…):** starts a new show from a template. One template can be the default for every new show.
- **Logs:** each day's log, including every GO, error and save, is kept in the Logs folder (**File › Show Log Folder**).

## Media check and convert

ShowCue checks every media file by decoding it on this computer, not by trusting the file extension.

- **What it flags:** files it can't play, such as ProRes video, AIFF audio and some other codecs. They're marked **⚠ can't play** in the cue list, and a red pill appears in the top bar. Adding such a file opens the converter straight away.
- **Seeing everything:** the Audio and Video tabs list every file with its status (see [Screens](#screens)).
- **Converting (File › Check & Convert Media…):** makes a copy next to the original and points the cues at the copy. The original is left alone. The bundled ffmpeg is used, or the system's own. Files inside **playlist folders** are checked too, and a playlist track that gets skipped because it can't play is added to the **can't play** pill. Once converted, the playlist plays the converted copy ("Song (ShowCue).wav") in place of the original.
  - Video becomes H.264 `.mp4`.
  - Video with transparency, such as ProRes 4444, becomes VP9 `.webm`, which keeps the alpha.
  - Audio becomes 24-bit `.wav`.
- **During a show:** checks pause while cues run, and converting asks first.

Formats that play: WAV, MP3, AAC/M4A, FLAC, Ogg/Opus; H.264, HEVC (on supported hardware), VP8/VP9 and AV1 video in MP4, MOV or WebM; PNG, JPEG, GIF, WebP, SVG and BMP stills.

## Reliability

- **Isolation:** audio plays through Web Audio on its own real-time thread. Video plays in separate output processes, and OSC and DMX are sent from the main process. Heavy work such as video decoding doesn't compete with cue timing.
- **No throttling:** background timer throttling and window occlusion throttling are turned off, so nothing slows down when a window is hidden. ShowCue asks the OS for above-normal priority where that's allowed, and the computer and displays are kept awake.
- **Fast GO:** moving to the next cue only touches the rows that change. The next three cues' audio is preloaded so GO is instant.
- **Errors:** a cue that fails to start, or fails while running, is stopped and logged without affecting anything else. Program errors are logged rather than shown as pop-ups.
- **Crashes:** if a video screen crashes, it restarts by itself.
- **Audio interface unplugged:** a red banner names the interface and the outputs it carried, and the audio pill turns red. Those outputs keep running silently so cues stay in time, and sound returns, in the right place, the moment the interface is plugged back in. In Settings you can instead send it to the computer's own output until it's back.
- **Audio device stops responding** (macOS switching devices, a network or Dante change, a busy interface): until now this froze every sound on that device, and every video whose sound goes through it, and new cues wouldn't move either. Now, if a device hasn't recovered within about 2 seconds, ShowCue moves it to a silent output so everything keeps running in time. A red **AUDIO DEVICE STOPPED RESPONDING** banner and a log line tell you, and ShowCue keeps retrying the real device (2.5 s, then 5 s, and so on, up to once a minute), so the sound comes back by itself when it works. Device stops and restarts are written to the log, for working out later what happened.
- **When an interface comes back** (plugged in again, or Dante reconnects after a reboot), whatever was playing into it is restarted on it by itself, so you don't need to pause and resume.
- **Changing audio outputs mid-show:** running cues are moved onto their new outputs, so they keep sounding. A cue whose output moved to a different interface finishes where it is.
- **Display unplugged:** that screen's picture is hidden, rather than landing on top of the operator's screen, and a red banner shows. Sound keeps playing. When the display is plugged back in, the picture returns full-screen, still playing. A screen that was opened before its display was connected moves onto the display as soon as it appears.
- **Sliders let go of the keyboard** as soon as you release them, so arrow keys, Page Down or Home meant for something else can't quietly move the last fader you touched.

## Editing

- **Adding cues:** use the Add buttons, or drag audio, video or image files onto the list.
- **Cues inside a group:** select the group and use the "inside" buttons. **Time in song** sets when each cue fires.
- **Testing:** **Fire this cue now** in the inspector tests a single cue. On an OSC cue, **Send now** sends just that message.
- **Show files:** show files (`.showcue`) are JSON. Media paths are stored relative to the show file, with the absolute path as a fallback, so you can move the folder between machines.
- **Missing media:** **File › Find Missing Media in Folder…** searches a folder and relinks missing files by name.
- **Right-click menus:** right-click a cue for fire / stop / standby, link or replace media, show its waveform, insert, cut / copy / paste, duplicate (also as a linked cue), colour, disable, move to another list and delete. The empty list area, list tabs, active cues, the log and the timeline have menus too. Timeline markers can be moved to the cursor or playhead, and empty timeline space can add a cue or play from that point. In Show mode the menu only offers fire, stop, standby and the waveform.
- **Cut / copy / paste:** Cmd/Ctrl+X, C and V work on the selected cue (outside text boxes). Pasted cues get new IDs, and a number that's already in use is cleared. Media paths are kept absolute, so cues can be pasted into another show.
- **Panel sizes:** drag the bars between the cue list and the timeline, active cues and log, and the inspector's left edge, to resize them. The side panels on the lighting tabs and the cue list columns resize the same way. Double-click a bar to reset it, or use **View › Reset Panel Sizes**. Sizes are kept on each computer.
- **Log:** the **Log** button shows and hides the log. It never opens by itself; new warnings show as a red count on the button. Right-click the log to copy it, clear it or open the log files.

## Video hardware notes

Each video screen is either a normal display output (HDMI, DisplayPort, USB-C or a display adapter) or a **Blackmagic DeckLink / UltraStudio** output.

### DeckLink / UltraStudio output (SDI and HDMI)

**Setting it up:**
1. Install **Blackmagic Desktop Video 16.6 or newer**.
2. In **Settings › Video / slide screens**, open a screen's display menu and choose the device from the *Blackmagic DeckLink / UltraStudio* list.
3. Pick the video format the projector, LED processor or switcher expects, such as 1080p25 or 1080i50.
4. Click **Open**. DeckLink screens reopen by themselves at launch when the device is connected.

**How it works:**
- **Rendering:** ShowCue draws that screen off-screen at the card's resolution and hands each new picture to the card.
- **Timing:** the card plays out on its own clock and repeats the newest picture until there's a new one, so the output never stutters. A still uses almost no processing power, and video plays at the card's frame rate.
- **Pixel format:** pictures go to the card as 8-bit RGB where it accepts that. Otherwise ShowCue converts them to 8-bit 4:2:2 YUV (Rec.709).
- **What carries over:** everything else about the screen works as usual: tick boxes on video cues, Replace, fades, Identify, stop scopes and the pre-show check. The pre-show check also reports dropped or late frames on the card.
- **Sound:** a video's sound still goes to the audio output chosen on the cue. Sound isn't embedded in the SDI/HDMI signal yet.
- **Multi-output cards:** each output of a card such as a DeckLink Duo or Quad appears as its own device, so several screens can use one card.
- **If it's unavailable:** if DeckLink support couldn't be built into your copy of ShowCue, or Desktop Video isn't installed, Settings says so and everything else works as normal.

The DeckLink support is a small native add-on in `native/decklink` (see its README). Building from source needs the platform's C++ tools: the Xcode command-line tools on Mac, or Visual Studio Build Tools on Windows. Without them the install skips the add-on.

## Testing

`npm test` runs the automated tests. On Linux they need `xvfb` for a virtual display; on a Mac they open real windows. They also run on GitHub for every push. They launch ShowCue, drive it and check what comes out:

- **Timing:** OSC cues fire on time, including timeline cues, "at song end" cues, auto-follow and GO over OSC.
- **Lighting:** the actual Art-Net and sACN packets carry the right levels, fades, 16-bit position, FX chase and block cues.
- **Show files and media:** cue lists (including opening older single-list shows), saving with backups, recovery copies, templates, bundles, media checking and conversion, the pre-show check, and Companion feedback.
- **Main/backup link:** a backup that starts late catches up mid-song, then follows every action, loads a changed show, and reports MAIN LOST.
- **DeckLink and hardware recovery:** DeckLink output through a simulated card, an audio interface unplugged and replugged, and a display unplugged and replugged.
- **Companion module:** the module's actions, feedback and presets against a running ShowCue.

To run only some tests, name them: `npm test -- timing link`.

## Licences

ShowCue is MIT licensed. The bundled fixture libraries keep their own licences, which are in `src/fixtures/`: QLC+ (Apache 2.0) and Open Fixture Library (MIT). The DeckLink add-on includes the Blackmagic DeckLink SDK 16.6 `include` files, unmodified, under the licence at the top of each file (© Blackmagic Design). The media converter runs a separate ffmpeg program from [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static), which is GPL-licensed. Its source is available from [ffmpeg.org](https://ffmpeg.org).
