# Urlbar Shortcuts

A [Sine](https://github.com/CosmoCreeper/Sine) mod for [Zen Browser](https://zen-browser.app) that adds icon-only website shortcuts around the new-tab popup (the floating bar that appears on Ctrl+T).

Minimal by design: no text, no clutter, and the search box and top-sites list are left untouched.

## Features

- **Four zones.** Put shortcuts at the top, bottom, left or right of the popup. Enable any combination.
- **Icon-only.** Each shortcut is just its icon. Hover to see the site name.
- **Automatic icons.** Icons are pulled from the website itself.
- **Custom icons.** Replace any icon with an image file or an image URL, or revert to the site's own icon.
- **Easy editing.** A cog in the search row turns on edit mode and shows a **+** in each enabled zone. Right-click an icon to change its address, change its icon, reorder or remove it.
- **Press new tab twice.** Press your new-tab hotkey again while the popup is open and a real new tab opens with your default new-tab page.
- **Backup and restore.** Export and import your shortcuts as a `.json` file.

## Install

1. Install [Sine](https://github.com/CosmoCreeper/Sine/releases/latest) in Zen.
2. In Zen, open **Settings → Sine Mods** and enable JavaScript from unofficial sources (`sine.allow-unsafe-js`).
3. In the Sine custom GitHub installer, enter `Zedliminal/zen-urlbar-shortcuts`.
4. Restart Zen.

## Usage

1. Press **Ctrl+T** (or your assigned new-tab hotkey) to open the popup.
2. Click the **cog** in the search row and switch on the zones you want.
3. Click **+** in a zone, enter a website address, and the icon is fetched automatically.
4. Click **Done**. Click any shortcut to open it in a new tab (middle-click or Ctrl-click opens it in the background).

## Advanced settings

Set these in `about:config` if needed.

| Pref | Default | Description |
|---|---|---|
| `zen-urlbar-shortcuts.second-press-opens-tab` | `true` | A second new-tab press opens a real new tab |
| `zen-urlbar-shortcuts.newtab-attribute` | `zen-newtab` | Attribute Zen puts on the URL bar for the new-tab popup. Change it if a Zen update renames it |
| `zen-urlbar-shortcuts.debug` | `false` | Log to the Browser Console (`Ctrl+Shift+J`) |

## Notes

- Shortcuts are stored locally in your Zen profile. Use **Export** and **Import** to move them between devices.
- The mod uses Zen's internal names, so a Zen update could break it. If that happens, disable the mod in Sine and Zen returns to normal.
- If a site blocks icon download, a coloured letter tile is shown. Set a custom icon to replace it.

## License

MIT
