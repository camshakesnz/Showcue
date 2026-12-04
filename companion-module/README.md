# companion-module-showcue

[Bitfocus Companion](https://bitfocus.io/companion) module for [ShowCue](https://github.com/camshakesnz/Showcue).

It connects to ShowCue over its control port (TCP 53001, newline-delimited JSON). It sends ShowCue's own commands and receives the show's cue lists, cues and button panel plus live state. From these it builds dropdowns, feedback, variables and ready-made presets. See [companion/HELP.md](companion/HELP.md).

## Build and install

```
npm install
npm run package        # makes showcue-<version>.tgz
```

In Companion 4.3 or newer, open **Modules** and choose **Import module package**, then pick the `.tgz`. For development, point Companion's developer modules folder at the folder containing this one.

`npm test` checks the definitions and talks to a running ShowCue if one is listening on 127.0.0.1:53001.
