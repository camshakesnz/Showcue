# ShowCue

A cue player in the style of QLab with a built-in lighting controller. It plays audio, video and slide cues, sends OSC, and drives lights directly over Art-Net or sACN, with no licence needed. It runs on Mac and Windows.

## Install on a Mac

1. Install Node.js (the LTS version) from https://nodejs.org.
2. Unzip this folder, open Terminal in it, and run:

   ```
   npm install
   npm run dist:mac
   ```

3. Open `dist/ShowCue-1.0.0-arm64.dmg` and drag ShowCue to Applications. Use the `x64` .dmg on an Intel Mac.

To run it without building an app, use `npm start`. To build for Windows, run `npm run dist:win` on a Windows PC. A GitHub Actions workflow is included that builds both when you push a `v*` tag.

The first time ShowCue sends or receives OSC, macOS asks to allow **incoming connections** and **local network** access. Click **Allow**. If you don't, the Hog never gets the cues.

## First-time setup (Show › Settings & Outputs, or Cmd+,)

- **Audio outputs:** the show has named outputs (it starts with just **Main**). Add more, such as *Video sound*, *MC sting* or *Foldback*. On each Mac, map every output to an interface and either a channel pair or one mono channel; **Test** plays a tone there. The names are saved in the show and the device mapping is saved per Mac, so the same show file works on main and backup with different interfaces. Each audio cue picks an **Audio output**, and each video cue picks where its sound goes (**Sound to**). Anything without a choice uses Main.
- **Video screens:** set up to 3 outputs, for example Projector, LED wall and Side screens. Give each a name and a display, then click **Open**. ShowCue remembers them and reopens them at launch. **Identify** shows the screen's number and name on that display.
- **Backup machine:** tick this on the second Mac. It then plays everything but sends no OSC.
- **OSC in:** port 53000. The Settings window shows this Mac's IP address for Companion.
- **OSC destinations:** enter the Hog 4 PC's IP address. The port is 7001, the Hog's OSC input.

## The VPC show files

`shows/VPC Big Show.showcue` and `shows/VPC Little Show.showcue` were built from the Master Programming Sheet: 220 and 85 Hog cues, every one placed at its time in the song.

Put both files in `Events/Victory Performance EOY Show/`, next to the `Audio` folder. They look for these files:

| Path (relative to the show file) | What |
|---|---|
| `Audio/Big/…`, `Audio/Small/…` | Songs. Run **File › Find Missing Media in Folder…** on the Audio folder: it matches your real file names by song title and item number. |
| `Audio/Walk-in`, `Audio/Intermission`, `Audio/Walk-out` | Folders of tracks. Each plays as a looping playlist in name order. |
| `Slides/Logo.png`, `Slides/Intermission.png`, `Slides/Awards.png`, `Slides/Raffle and sponsors.png` | Slides |
| `Video/B33 Video Project.mp4` | Video Project |

How each item is laid out:

- **B06S – standby (blue).** Fires Hog `501.600` (blue in). It also takes down any slide that's still up, such as Awards. Tap and MC mic reminders appear in the STANDBY box.
- **B06 – run (green).** A timeline group holding the song, one OSC cue per look at its time in the song, and `501.699` (blue out). The blue-out is set to **fire when the song ends**, so it always lands on the real end of the track. Look cues follow the audio clock, so pausing keeps them in sync.
- MC, Awards, Raffle, Intermission and Video Project items each have their own cue. B00 and L00 are pre-show (Hog cue 10, logo and walk-in music). B00X and L00X are house to half (walk-in fades out). B99 and L99 are post-show.

## Video and stills
- **Screens:** each video or still cue has tick boxes for which screens it goes to. A video's sound plays from the lowest-numbered screen it's on.
- **Replace:** on by default for new cues. The cue crossfades out whatever is already on those screens, using the fade-in time. A cue that's also on other screens stays up there.
- **Without Replace:** the new cue layers on top.
- **Stills:** stay up until they're replaced, stopped, or their "Show for" time runs out.
- **Videos:** clear when they finish, unless **Loop** or **Hold last frame** is on.
- **Clearing the screens:** use a **Stop** cue set to **All video & slides**, or the **Clear video** button.
- **Logo or holding slide:** make a still cue, tick **Button only** so GO skips it, and put a **Fire / stop (toggle)** button on the button panel for it.

## Button panel (Show › Button Panel, Cmd/Ctrl+B)

This is a small separate window of big buttons. It can stay on top, sit on a touch screen, or go beside the cue list. Set it up with **Show › Edit Buttons…**. **Add starter set** gives you GO, Clear audio, Clear video, Panic, Blackout, Release lights, DMX on/off and Pause.

- **Actions:** fire a cue, fire/stop a cue (toggle), stop a cue, GO, standby next or previous, clear audio, clear video and slides, clear both, pause/resume, panic, blackout, release lights, and DMX on/off.
- **Fade:** clear, stop and release actions take an optional fade time in seconds.
- **Highlights:** a button lights up while its cue is running, or while blackout, DMX or pause is on.
- **Keys:** with the window focused, number keys 1–9 press the first nine buttons.
- **Companion:** every button can also be pressed with `/button/N`.
- **Typical uses:** hazer on/off and house lights (as independent light cues), the logo slide, walk-in music.

## Running the show

| Key | Does |
|---|---|
| Space | GO |
| Esc | Panic: fades everything out. Press it twice to stop immediately |
| P | Pause or resume everything |
| ↑ / ↓ | Move the standby cue |
| Cmd+E | Switch between Edit and Show mode. Show mode hides the editing tools and locks the list |
| Cmd+. | Stop everything |

The RUNNING box counts down the current song.

## Timeline (waveform editor)

Select a song, a video or a timeline group, and the timeline under the cue list shows its waveform. Each cue inside the group appears as a marker at the time it fires. The Timeline button in the top bar shows or hides it.

| Do this | To |
|---|---|
| Drag a marker | Move the cue. It snaps to 0.1 s; hold Alt for 0.01 s |
| Click a marker | Select that cue and edit its message in the inspector |
| Double-click, **M** or **+ Cue here** | Add a lighting cue at that point. It's numbered as a point cue between its neighbours (e.g. `501.604.5`) |
| `,` / `.` | Nudge the selected cue 0.1 s earlier or later. Shift = 1 s, Alt = 0.01 s |
| Click the waveform, then **▶ Play from cursor** (or Enter) | Rehearse from that point. With **Chase lighting** on, the last lighting cue before that point fires first, so the stage matches the song |
| Click the ruler while it's playing | Jump to that point |
| **T** while it's playing | Move the selected cue to the playhead, for timing cues by ear |
| Drag the orange handles | Trim the start or end of the song |
| Cmd/Ctrl + scroll, or − / + / Fit | Zoom |

The playhead runs along the waveform, and each marker flashes as it fires. In Show mode the timeline follows whichever song is running, and markers can't be dragged. A plain song can be given lighting cues with **Add cues to this song…**, which turns it into a timeline group. Light cues appear as blue markers. Double-clicking after a light cue adds another light cue there, which you then fill from the Programmer with **Update**.

**Undo and redo** (Cmd+Z / Cmd+Shift+Z) work for every edit, including timeline drags.

## Lighting

ShowCue can run the lights itself over Art-Net or sACN: you patch fixtures, build looks in the Programmer, save palettes, and record light cues. Light cues go in the cue list, or inside a song's timeline group where they sit on the waveform like any other cue.

### Patch
- **Add fixtures…** searches the bundled libraries:
  - [QLC+](https://github.com/mcallegari/qlcplus): about 1,780 fixtures, Apache 2.0.
  - [Open Fixture Library](https://github.com/OpenLightingProject/open-fixture-library): about 650 fixtures, MIT.
  - Generic dimmer, RGB, RGBW, RGBA, RGBWA+UV and hazer profiles.
- Choose the mode, quantity, first fixture number, universe and address. The next free address is filled in for you.
- **Import fixture file…** reads QLC+ `.qxf`, Open Fixture Library `.json` and GDTF `.gdtf` files.
- **New custom profile…**, or **Edit a copy of this profile** on a patched fixture, opens the profile editor. For each channel you set its name, what it does, whether it's a 16-bit fine channel, its default value, and labelled ranges such as wheel slots and shutter states.
- **Groups:** create them from the selection, add to them, remove from them and reorder them. A group's order is the order effects run across its fixtures.
- **Per fixture:** invert pan or tilt.
- The fixture list highlights address conflicts, and the DMX monitor shows every channel live.
- Patched profiles are saved inside the show file, so the show opens anywhere.

### Programmer
- **Stage plot:** click or drag a box to select fixtures. Use **Arrange plot** to lay them out like the rig. Group buttons select whole groups, and ◀ ▶ (or `[` `]`) step through a group one fixture at a time.
- **Intensity, Colour, Position, Beam and Raw tabs:**
  - **Colour:** the colour picker and swatches convert automatically for RGB(W/A), CMY and colour-wheel fixtures.
  - **Position:** a pan/tilt pad with fan.
  - **Beam:** gobo, prism and shutter slots, and focus, zoom and frost.
- **FX tab:** effects run on the selection in the order you selected it.
- **Locate (L):** brings the selection to full, open white and centred.
- **Clear (C):** empties the programmer.
- **Blind:** edit without changing the stage.
- **Grand master** and **Blackout** buttons.
- **Record cue (R):** records a new cue after the selected cue, records into the current timeline at the cursor or playhead, or merges into or replaces the selected light cue.
- **Record palette:** saves the programmer's values as a palette.

Recording stores values by **group** whenever a whole group has the same values. Cues therefore follow you when you re-patch or change a group.

### Auto-create groups & palettes
Once fixtures are patched, **Auto-create groups & palettes…** (on the Patch or Palettes tab) builds a starting kit:
- **Groups:**
  - All of each fixture type.
  - Odd/even and left/right halves for types with 4 or more fixtures. Left and right come from the stage plot.
  - All movers.
- **Intensity:** Off, 25%, 50%, 75% and Full.
- **Colours:** Red, Orange, Amber, Yellow, Lime, Green, Cyan, Light Blue, Blue, Lavender, Purple, Magenta, Pink, Warm White, White and Cool White. Each is converted for RGB(W/A), CMY, hue/saturation or colour-wheel fixtures. Wheel fixtures get the nearest colour on the wheel.
- **Beam:** Narrow, Mid and Wide zoom, set the right way round for each fixture. Also Open, which takes out the gobo, prism and frost.
- **Position:** Centre.
- **FX library:** adds any built-in effects the show doesn't have yet.

Run it again after re-patching. It updates the palettes it made itself and never duplicates groups or touches palettes you recorded.

### Palettes & FX
- **Palette types:** Intensity, Colour, Position, Beam, plus Presets that hold every attribute. Cues **reference** palettes, so updating a palette updates every cue that uses it.
- **Colour palettes** also keep a colour. A fixture that wasn't in the palette when it was recorded still gets that colour, converted for its type.
- **FX:**
  - Intensity: pulse, wave, chase, sparkle, flash and flicker.
  - Position paths: circle, oval, figure 8, square, triangle, diagonal sweep, pan sweep, tilt sweep, ballyhoo and fan sweep. Tilt size relative to pan squashes or stretches any shape.
  - Colour: rainbow and chase.
  - Beam: zoom breathe.
  - Each has rate (BPM), size, spread, wings and direction.
  - Edit an FX here and every cue that uses it changes too.
- **Fanning:** spread offsets each fixture along the effect. At 0 all move together, at 180 alternate fixtures move opposite, and at 360 they're evenly spaced, for chases and waves. Wings mirrors the spread out from the centre. In the Programmer, the Position tab also has Fan pan and Fan tilt for static fans.
- To apply a tile to the selected fixtures, click it. To edit a tile, turn on **Edit** or Alt-click it.

### Light cues
- **Fade:** set one fade time for the cue, or separate times for intensity, colour, position and beam.
- **Block:** everything not in the cue goes back to its default.
- **Stop earlier FX:** stops effects still running from earlier cues.
- Cues **track**: values stay until a later cue changes them.
- **Rehearsing in a timeline:** when you jump or start part-way through, ShowCue replays every earlier light cue instantly, so the stage matches that point in the song.
- **Load into programmer** brings a cue's contents back into the programmer to edit.

### Hazers, house lights and other independents
- **Independent fixtures:** tick **Independent** on a fixture in the Patch tab. Block cues and Release then leave it alone.
- **Button-only cues:** put a haze cue (for example *HZON*: hazer output 40%, fan 60%) and a *HZOFF* cue in the cue list, and tick **Button only**. GO skips button-only cues. Fire them from a Stream Deck button in Companion with `/cue/HZON/start`.

### Blackmagic DeckLink / UltraStudio

ShowCue can't output to DeckLink cards directly. Current macOS versions of Desktop Video don't present a DeckLink as an extra display, so an app can't put a window on it the way it can with HDMI or USB-C. For now, use ordinary display outputs: HDMI/USB-C, or converters such as an HDMI-to-SDI Micro Converter. Blackmagic's *SDI ScanConverter* app (Mac App Store) can mirror a window or display to a DeckLink. Native DeckLink output through the Blackmagic SDK could be added later.

## Editing a palette for one fixture type
Open a palette on the Palettes tab (turn on **Edit**, or Alt-click it). Under **Per fixture type**, click **Edit** next to a type. Its fixtures load into the Programmer with the palette's values. Adjust them, then click **Save for this fixture type** or **Save for selected fixtures only**. **Reset** puts a type back to the automatic conversion. A palette change shows on stage straight away wherever that palette is live, so you can tune colours by eye.

### Blind and DMX output
- **Blind:** the stage plot shows what you're programming while the rig keeps playing the cues.
- **DMX: LIVE / OFF:** in the Programmer, this switches this computer's output on or off. When it's off, the rig holds its last values.

### Output (Settings)
- **Send DMX from this computer:** off by default. Turn it on once you're connected to the lighting network.
- **Network interface:** choose which network connection to send from.
- **Outputs:** add one row per universe:
  - Art-Net: subnet broadcast, 255.255.255.255 or a unicast IP. The port-address 0 means Net 0, Sub-net 0, Universe 0.
  - sACN: multicast or a unicast IP.
- Backup mode never sends DMX, so two Macs can't fight over the rig.

## Companion (Generic OSC module, UDP to this Mac on port 53000)

| Address | Does |
|---|---|
| `/go` | GO |
| `/panic` | Fade out everything (send it twice to stop immediately) |
| `/stop` | Stop everything now |
| `/pause`, `/resume`, `/togglepause` | Pause or resume |
| `/playhead/next`, `/playhead/previous` | Move the standby cue |
| `/playhead/B06S` | Set the standby cue to B06S |
| `/cue/B06S/go` | Set the standby cue to B06S and GO |
| `/cue/B06/start` | Fire B06 without moving the standby cue |
| `/cue/B06/stop` | Stop B06 |
| `/button/3` | Press button 3 on the button panel |
| `/action/clear-audio`, `/action/clear-video`, `/action/clear-all` | Clear audio, video and slides, or both. An optional number argument sets the fade in seconds. |
| `/action/blackout`, `/action/blackout/on`, `/action/blackout/off` | Lighting blackout (toggle, on, off) |
| `/action/release-lights` | Release lighting to its defaults |
| `/action/dmx/on`, `/action/dmx/off` | DMX output on or off |

Addresses that start with `/workspace/<id>/` (the QLab style) are also accepted. For main and backup, send each button to both Macs.

## Editing

- Use the Add buttons, or drag audio, video or image files onto the list.
- To add cues inside a group, select the group and use **+ osc inside** and the other "inside" buttons.
- For a cue inside a group, **Time in song** sets when it fires.
- **Fire this cue now** in the inspector tests a single cue. On an OSC cue, **Send now** sends just that message.
- Saving keeps media paths relative to the show file, so the same file works on both Macs. Each save keeps a copy of the previous version as `.showcue.bak`.
