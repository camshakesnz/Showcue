# showcue-decklink

Blackmagic DeckLink / UltraStudio video output for ShowCue, as a Node-API addon.

- `info()` – whether Desktop Video is installed, and its version
- `devices()` – DeckLink devices with the video modes each can output
- `open(deviceId, modeId)` – start scheduled output; returns `{ handle, width, height, fps, pixelFormat }`
- `push(handle, bgraBuffer, width, height, stride)` – the newest picture; the card repeats it until the next one
- `status(handle)`, `close(handle)`

Frames are pulled by the card's own clock, so output timing never depends on how fast ShowCue renders.
8-bit BGRA is sent when the device accepts it; otherwise frames are converted to 8-bit 4:2:2 YUV (Rec.709).

Needs Blackmagic Desktop Video 16.6 or newer on the computer.

`sdk/` holds the unmodified `include` folders of the Blackmagic DeckLink SDK 16.6, distributed under the
licence at the top of each file. Copyright © Blackmagic Design.
