# Limitless for Obsidian

**Your vault as a living galaxy.** Folders become star systems, notes become stars, links become light between them, and a black hole sits at the centre of it all.

![A vault drawn as a galaxy of stars around a black hole, with the Library, Tour and Settings controls](screenshots/galaxy.png)

Limitless is a plugin for [Obsidian](https://obsidian.md) that draws your vault as an interactive galaxy you can fly through, search and tidy, with a greeting, a quote of the day and a memory dashboard in the sidebar.

It is the Obsidian companion to [Limitless for Claude](https://github.com/LimitDev-AI/Limitless), which gives Claude a memory stored as Markdown. Point that memory at your vault and everything Claude remembers shows up here as stars. You don't need the Claude extension to use this plugin.

## Features
- **The galaxy.** Each top-level folder is a star system. Each note is a star, bigger when it has more links or more words. Links between notes are drawn as light. New notes are born with a flash, and edited notes pulse.
- **A greeting that knows you.** Set your name and get a welcome, a quote of the day and a "since you were last here" summary.
- **Library panel** (press /). Search stars and systems, browse **Home**, **Systems** and **Notes**, add a new star, or open a random one.
- **Star cards.** Click a star to see its folder, age, links, an excerpt and its linked notes. Open it, open it to the right, or move it to the trash.
- **Tour.** The play button flies through your star systems one by one.
- **Memory dashboard.** A sidebar view with your stats, recent changes and systems. It is great next to your notes.
- **Select and trash.** Pick several notes in the Notes tab and move them to the trash together, after a confirmation.
- **Status bar.** A small stars · systems count. Click it to open the galaxy.

![The memory dashboard in the sidebar, next to an open note (shown with the Limitless theme)](screenshots/dashboard.png)

## Controls
| Action | How |
|---|---|
| Move the view | Left-drag, or **W A S D** (and **Q** / **E** for down and up) |
| Turn the view | Right-drag, Shift-drag, or the arrow keys |
| Fly forward and back | Scroll |
| Zoom | **+** and **-**, the zoom buttons, or Ctrl-scroll |
| Reset the view | **0**, the home button, or double-click empty sky |
| Open the Library | **/** |
| Open a star's note | Double-click it, or Ctrl/Cmd-click |
| Close a card or panel | **Esc** |

## Commands
Open the command palette and search for **Limitless**:
- **Open galaxy**
- **Open memory dashboard**
- **Show current note in the galaxy**

## Settings
**Settings > Limitless**
- **Your name** for greetings.
- **Memory folder.** That folder's system glows ember and gets its own section on the dashboard. Defaults to AI Memory.
- **Open the galaxy at startup.**
- **Quote of the day.**
- **Auto rotate.**
- **Quality.** Lower it if the galaxy feels slow on a large vault or an older computer.
- **Reduce motion.** Freezes orbits and animations. Your system's reduced-motion setting is also respected.

## Install
### From the community plugins list
Once Limitless is listed: **Settings > Community plugins > Browse**, search for **Limitless**, install and enable.

### With BRAT
Install [BRAT](https://github.com/TfTHacker/obsidian42-brat), then add this repository: `LimitDev-AI/Limitless-Obsidian-Plugin`.

### Manually
1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/LimitDev-AI/Limitless-Obsidian-Plugin/releases/latest).
2. Put them in `<your vault>/.obsidian/plugins/limitless/`.
3. Reload Obsidian, then enable **Limitless** under **Settings > Community plugins**.

## Works well with
[Limitless theme](https://github.com/LimitDev-AI/Limitless-Obsidian-Theme), an Obsidian theme drawn from the same galaxy. The plugin looks the same with any theme, because it carries its own palette.

## Privacy and safety
- No network requests and no telemetry. Everything stays in your vault.
- Limitless only changes your notes when you ask it to: **Add a star** creates a note, and **Move to trash** sends one to the trash. Trashing follows your **Files and links > Deleted files** setting, and always asks first.
- Your settings are stored in the plugin's `data.json`.

## Notes
- Built and tested on desktop Obsidian 1.15. It uses no desktop-only APIs, but mobile hasn't been tested.
- Systems are top-level folders. Notes at the root of the vault are grouped into a system called **Core**.
- It reads your vault live, so it keeps up as you write.

## Development
The plugin is a single plain JavaScript file with no build step. Edit `main.js` and `styles.css`, then reload Obsidian.

To release: update `version` in `manifest.json`, add it to `versions.json`, tag the commit with the same version number, and attach `main.js`, `manifest.json` and `styles.css` to the GitHub release.

## License
[MIT](https://github.com/LimitDev-AI/Limitless-Obsidian-Plugin/blob/main/LICENSE) © 2026 Limit Dev AI