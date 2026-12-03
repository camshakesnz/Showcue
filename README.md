# ShowCue

A simple cue player in the style of QLab. It plays audio, video and slide cues and fires lighting cues over OSC, with no licence needed. It runs on Mac and Windows.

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

- **Audio output:** pick the interface that feeds the TF. Video sound goes to the same output.
- **Video output screen:** pick the projector, then click **Open**. ShowCue remembers it and reopens it at launch.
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

The playhead runs along the waveform, and each marker flashes as it fires. In Show mode the timeline follows whichever song is running, and markers can't be dragged. A plain song can be given lighting cues with **Add cues to this song…**, which turns it into a timeline group.

**Undo and redo** (Cmd+Z / Cmd+Shift+Z) work for every edit, including timeline drags.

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

Addresses that start with `/workspace/<id>/` (the QLab style) are also accepted. For main and backup, send each button to both Macs.

## Editing

- Use the Add buttons, or drag audio, video or image files onto the list.
- To add cues inside a group, select the group and use **+ osc inside** and the other "inside" buttons.
- For a cue inside a group, **Time in song** sets when it fires.
- **Fire this cue now** in the inspector tests a single cue. On an OSC cue, **Send now** sends just that message.
- Saving keeps media paths relative to the show file, so the same file works on both Macs. Each save keeps a copy of the previous version as `.showcue.bak`.
