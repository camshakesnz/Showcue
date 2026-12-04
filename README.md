# ShowCue

ShowCue is a free cue player for live events, in the spirit of QLab, with a lighting controller built in. One cue list can run:

- **Audio:** songs, stings, and looping playlists, sent to named outputs and channels.
- **Video and stills:** up to 3 screens, with per-cue screen selection, crossfades and replace.
- **OSC:** to cue a lighting console, media server, mixer or anything else that listens.
- **Lighting:** patch fixtures from open-source libraries and program with a Programmer, palettes and an FX engine. Output goes over Art-Net or sACN.
- **Timelines:** cues placed on a song's waveform that fire at exact points in the track and stay in sync when you pause or scrub.

It also has a button panel and full OSC remote control for Bitfocus Companion and Stream Decks, plus main/backup operation. It runs on macOS and Windows.

---

## Contents

- [Install](#install)
- [Settings](#settings)
- [Cue types](#cue-types)
- [Running a show](#running-a-show)
- [Timeline (waveform editor)](#timeline-waveform-editor)
- [Video and stills](#video-and-stills)
- [Audio outputs](#audio-outputs)
- [Button panel](#button-panel)
- [Lighting](#lighting)
- [Remote control (OSC)](#remote-control-osc)
- [Main and backup machines](#main-and-backup-machines)
- [Editing and show files](#editing-and-show-files)
- [Video hardware notes](#video-hardware-notes)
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

Open **Show › Settings & Outputs** (Cmd/Ctrl+,). Some settings are saved in the show file and travel with it. Others belong to the machine and are kept on each computer.

| Setting | Saved in | What it does |
|---|---|---|
| Audio outputs | Names in the show, devices per machine | Named outputs mapped to an interface and channels. See [Audio outputs](#audio-outputs). |
| Video screens | Machine | Up to 3 output windows, each with a name and a display. **Open** shows the window; **Identify** shows each screen's number and name. Open screens reopen at launch. |
| OSC destinations | Show | Name, IP address and port of each device that OSC cues send to. |
| OSC in | Machine | The port ShowCue listens on (default 53000). Settings shows this machine's IP address. |
| Lighting output | Machine | Art-Net and sACN universes, the network interface, and the master DMX on/off switch. See [Lighting output](#lighting-output). |
| Backup machine | Machine | Plays everything but sends no OSC and no DMX. See [Main and backup](#main-and-backup-machines). |
| GO guard, panic fade | Show | Ignores a second GO within a short time, and sets the panic fade-out time. |

## Cue types

| Type | Does |
|---|---|
| **Audio** | Plays a file with level, fade in and out, trim, loop, and output choice. **Playlist** mode plays every track in a folder in name order, looping. |
| **Video** | Plays a video or shows a still on the chosen screens. Options: fit, fades, loop, hold last frame, a "show for" time on stills, replace, and where the sound goes. |
| **OSC** | Sends a message to one of the OSC destinations. |
| **Light** | Recalls a lighting look from the built-in lighting controller. |
| **Timeline group** | A song or video with cues inside it, each fired at a set time in the track. |
| **Fade** | Fades another cue's level (or a video's opacity), and can stop it at the end. |
| **Stop** | Stops one cue, all audio, all video and slides, or everything, with an optional fade. |
| **Memo** | A note in the list. It does nothing when fired. |

Every cue has a number, name, colour, notes and pre-wait. It also has an **After this cue** setting: *Wait for GO*, *Auto-continue* (the next cue starts at the same time) or *Auto-follow* (the next cue starts when this one ends).

**Button only:** GO skips the cue, so it can be fired only from the button panel, OSC or by clicking. Use it for things that happen outside the running order, such as a hazer, house lights or a holding slide.

## Running a show

| Key | Does |
|---|---|
| Space | GO |
| Esc | Panic: fades everything out. Press twice to stop immediately. |
| P | Pause or resume everything |
| ↑ / ↓ | Move the standby cue |
| Cmd/Ctrl+E | Switch between Edit and Show mode. Show mode hides the editing tools and locks the list. |
| Cmd/Ctrl+. | Stop everything |
| Cmd/Ctrl+B | Open the button panel |

The **STANDBY** box shows the next cue and its notes, so you can use the notes for reminders. The **RUNNING** box counts down the current track.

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
- **Checks:** the fixture list highlights address conflicts, and a DMX monitor shows every channel live.
- **Portability:** patched profiles are saved inside the show file, so the show opens on any machine.

To refresh the bundled libraries, run `node tools/update-fixture-library.js`.

### Programmer

- **Stage plot:** click or drag a box to select fixtures. **Arrange plot** lays them out like the rig. Group buttons select whole groups, and ◀ ▶ (or `[` `]`) step through a group one fixture at a time.
- **Intensity, Colour, Position, Beam and Raw tabs:**
  - Colour: picks and swatches convert automatically for RGB(W/A), CMY, hue/saturation and colour-wheel fixtures.
  - Position: a pan/tilt pad, with fan pan and fan tilt.
  - Beam: gobo, prism and shutter slots, plus focus, zoom, iris and frost.
- **FX tab:** effects run on the selection in the order you selected it.
- **Locate (L)** brings the selection to full, open white and centred. **Clear (C)** empties the programmer.
- **Blind** lets you edit without changing the stage (see below).
- **Grand master** and **Blackout**.
- **Record cue (R):** records a new cue after the selected cue, records into the current timeline at the cursor or playhead, or merges into or replaces the selected light cue.
- **Record palette:** saves the programmer's values as a palette.

Recording stores values by **group** wherever a whole group has the same values, so cues follow you when you re-patch or change a group.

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

- **Palette types:** Intensity, Colour, Position, Beam, plus Presets that hold every attribute.
- **Cues reference palettes:** updating a palette updates every cue that uses it, live on stage.
- **Colour palettes** keep a colour, so a fixture that wasn't in the palette when it was recorded still gets the right colour, converted for its type.
- **Per fixture type:** open a palette (turn on **Edit**, or Alt-click it), then click **Edit** next to a type under **Per fixture type**. Its fixtures load into the Programmer. Adjust them by eye, then click **Save for this fixture type** or **Save for selected fixtures only**. **Reset** goes back to the automatic conversion.
- **FX:**
  - Intensity: pulse, wave, chase, sparkle, flash, flicker.
  - Position paths: circle, oval, figure 8, square, triangle, diagonal sweep, pan sweep, tilt sweep, ballyhoo, fan sweep. Tilt size relative to pan squashes or stretches any shape.
  - Colour: rainbow, chase.
  - Beam: zoom breathe.
  - Each effect has rate (BPM), size, spread, wings and direction. Edit an FX in the library and every cue using it follows.
- **Fanning:** spread offsets each fixture along the effect. At 0° all fixtures move together, at 180° alternate fixtures move opposite, and at 360° they're evenly spaced, for chases and waves. **Wings** mirrors the spread out from the centre.

### Light cues

- **Fade:** set one fade time, or separate times for intensity, colour, position and beam.
- **Tracking:** values stay until a later cue changes them.
- **Block:** everything not in the cue returns to its default (independents excepted).
- **Stop earlier FX:** stops effects still running from earlier cues.
- **Load into programmer:** brings a cue's contents back into the programmer to edit.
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
| `/button/<N>` | Press button *N* on the button panel |
| `/action/clear-audio`, `/action/clear-video`, `/action/clear-all` | Clear audio, video and slides, or both. An optional number argument sets the fade in seconds. |
| `/action/pause`, `/action/panic` | Pause/resume all; panic |
| `/action/blackout`, `/action/blackout/on`, `/action/blackout/off` | Lighting blackout: toggle, on, off |
| `/action/release-lights` | Release lighting to defaults |
| `/action/dmx/on`, `/action/dmx/off` | This machine's DMX output on or off |

QLab-style addresses beginning `/workspace/<id>/` are also accepted. **Help › OSC** in the app shows the same list.

### Sending OSC to a lighting console

Add the console as an **OSC destination**, then use OSC cues. For example, on a Hog 4 (OSC input port 7001), send `/hog/playback/go/0` with the cue number as a string argument, such as `"1.5"` for list 1 cue 5. Any device that accepts OSC can be cued the same way.

## Main and backup machines

Run the same show file on two computers and tick **Backup machine** on the second one. Both run the cues when they get the same GOs (send every Companion button to both), but only the main machine sends OSC and DMX, so the two can't fight over the lighting. If the main machine fails, untick Backup on the other one and carry on.

## Editing and show files

- **Adding cues:** use the Add buttons, or drag audio, video or image files onto the list.
- **Cues inside a group:** select the group and use the "inside" buttons. **Time in song** sets when each cue fires.
- **Testing:** **Fire this cue now** in the inspector tests a single cue. On an OSC cue, **Send now** sends just that message.
- **Saving:** show files (`.showcue`) are JSON. Media paths are stored relative to the show file, so you can move the folder between machines. Each save keeps the previous version as `.showcue.bak`.
- **Missing media:** **File › Find Missing Media in Folder…** searches a folder and relinks missing files by name.

## Video hardware notes

Each video screen is a normal display output: HDMI, DisplayPort, USB-C, or a display adapter. For SDI, use a display-to-SDI converter.

**Blackmagic DeckLink / UltraStudio** cards aren't supported directly. Current macOS versions of Desktop Video don't present a DeckLink as an extra display, so an app can't put a window on it. Blackmagic's *SDI ScanConverter* (Mac App Store) can send a window or display to a DeckLink in the meantime. Native output through the DeckLink SDK is a possible future addition.

## Licences

ShowCue is MIT licensed. The bundled fixture libraries keep their own licences, which are in `src/fixtures/`: QLC+ (Apache 2.0) and Open Fixture Library (MIT).
