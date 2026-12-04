# Sti-Key

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-1B8755.svg)](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
[![Chrome 114+](https://img.shields.io/badge/Chrome-114%2B-4285F4.svg?logo=googlechrome&logoColor=white)](https://www.google.com/chrome/)
[![Firefox 142+](https://img.shields.io/badge/Firefox-142%2B-FF7139.svg?logo=firefoxbrowser&logoColor=white)](https://www.mozilla.org/firefox/)

**Send WhatsApp Web stickers by typing a tag.** Type `\cat` in any chat, press Enter, and the sticker goes out.

Sti-Key is a browser extension. All your stickers and tags are stored on your own device, inside your browser. Nothing is uploaded anywhere: there's no account, no server and nothing to keep running.

<!-- TODO: add a short demo GIF here: typing \cat, the sticker strip opening, Enter -->

## What you can do

- **Send by tag.** Type `\` and a tag, pick from the strip that opens above the message box. Works in DMs, groups and your own chat.
- **Reply with a sticker.** Open Reply on any message first, and the sticker goes out as a reply to it.
- **Save stickers people send you.** Reply to a sticker with `\save`. The text never gets sent.
- **Bring in the stickers you already have.** Import your WhatsApp favourites, recent stickers or everything in a chat, plus `.wastickers` and `.zip` packs.
- **Make your own.** Turn a PNG, JPG or WebP into a sticker, cut to a circle, square, rectangle or any shape you draw, with an optional white outline.
- **Back up and restore** your whole library as one file.

It follows WhatsApp's light or dark mode and uses WhatsApp's own colors and font, so it feels like part of WhatsApp Web.

## Install

### You need

- A desktop browser: Chrome, Edge, Brave or another Chromium browser (version 114 or newer), or Firefox 142 or newer
- [Node.js](https://nodejs.org/) 18 or newer, to build the extension once
- WhatsApp Web, signed in

### Build it

```bash
git clone https://github.com/Kishalll/sti-key.git
cd sti-key/client
npm install
cd ..
npm run build
```

This creates the ready-to-load extension in the `extension/` folder.

### Load it into your browser

**Chrome, Edge, Brave**

1. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`).
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `extension/` folder.

**Firefox**

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on** and choose `extension/manifest.json`.

> Firefox removes temporary add-ons when it restarts, so you'll need to load it again after each restart.

Then open [web.whatsapp.com](https://web.whatsapp.com). If it was already open, reload the tab.

### Update

```bash
git pull
npm run build
```

Then reload Sti-Key on your browser's extensions page and reload the WhatsApp tab.

## Getting started

1. **Open the panel.** On the WhatsApp tab, click the Sti-Key icon in the toolbar or press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>.</kbd>
2. **Add some stickers.** Click **Add**. The quickest start is **From WhatsApp → Favourites → Import all**, which copies the stickers you've starred in WhatsApp.
3. **Give them tags.** Imported stickers are named `untitled1`, `untitled2`... Hover a sticker in the panel and click the pencil to rename it, for example to `cat`.
4. **Send one.** In any chat, type `\cat`. A strip of matching stickers opens above the message box. Press Enter.

## Using Sti-Key

### Sending stickers

Type `\` followed by a tag, at the start of your message or after a space. The strip shows matches in this order: exact tag, tags that start with what you typed, then tags that contain it. So `\ca` finds `cat`, `cat_laugh` and `scary_cat`.

- <kbd>←</kbd> <kbd>→</kbd> (or <kbd>↑</kbd> <kbd>↓</kbd>, or the mouse wheel) move through the strip
- <kbd>Enter</kbd>, <kbd>Tab</kbd> or a click sends
- <kbd>Esc</kbd>, clicking elsewhere or switching chats closes it

It works mid-sentence too: in `ok \lol`, only `\lol` is removed and `ok` stays in the box. Tags work with letters, numbers, `_` and `-`.

You can also click any sticker in the side panel to send it to the chat that's open.

While a sticker is sending you'll see **Sending...** above the message box, then **Sent**. WhatsApp Web can take a few seconds to show it in the chat.

### Replying with a sticker

Open Reply on a message the way you normally would, then send a sticker by tag or from the panel. It's sent as a reply to exactly that message, in any chat, whether the message is yours or someone else's.

### Saving stickers from chats

Reply to a sticker and type `\save`, then press Enter. A small popup asks for a name; press Enter to save it, or <kbd>Esc</kbd> to save it as `untitled1`, `untitled2`... You can also type the name straight away: `\save party_cat`.

The `\save` text is never sent to the chat.

### The side panel

- **Search** by tag at the top.
- Click the card under the search bar to see **all your tags** with how many stickers each has. Click a tag to show its stickers.
- **Click a sticker** to send it.
- Hover a sticker to **rename** (pencil) or **delete** it (trash icon, then confirm).
- The switch in the top right toggles **light and dark**. By default it follows WhatsApp's mode.

The panel only works on the WhatsApp Web tab. In Chrome it hides on other tabs. In Firefox it shows a "Go to WhatsApp" page instead, because Firefox doesn't let extensions close their sidebar on their own.

### Adding stickers

Everything below lives behind the **Add** button.

**Your own images.** Drop or pick a PNG, JPG or WebP. Choose a shape:

| Shape | What you get |
| --- | --- |
| Whole | The full picture, with clear space around it |
| Freehand | Draw around the part you want to keep |
| Square, Circle | Drag and zoom to frame it |
| Rectangle | Same, in 4:3, 3:4, 16:9 or 9:16 |

Turn on **White outline** for the classic cut-out sticker look. Give it a tag and click **Save**. Sti-Key makes a 512×512 WebP under WhatsApp's 100 KB sticker limit.

**Sticker packs.** Drop a `.wastickers` or `.zip` pack. Choose whether to take the stickers, the images inside it, or both, then tag each one (or skip it). Animated stickers stay animated.

**From WhatsApp.** Pick **Favourites**, **Recent** or **This chat** (every sticker in the chat that's open; scroll up first to include older ones). Then:

- **Import all** adds them as `untitled1`, `untitled2`... to rename later
- **Review one by one** lets you tag each sticker or skip it

Stickers already in your library are skipped either way.

**Backups.** **Back up library** saves every sticker and tag into one `.json` file. To restore, on the same or another computer, drop that file into the box at the top of the Add screen. Stickers you already have are skipped.

## Keyboard shortcuts

| Where | Keys | Does |
| --- | --- | --- |
| Anywhere | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>.</kbd> | Opens the panel (toggles the sidebar in Firefox) |
| Sticker strip | <kbd>←</kbd> <kbd>→</kbd> <kbd>↑</kbd> <kbd>↓</kbd> | Move |
| Sticker strip | <kbd>Enter</kbd> or <kbd>Tab</kbd> | Send |
| Sticker strip | <kbd>Esc</kbd> | Close |
| `\save` popup | <kbd>Enter</kbd> / <kbd>Esc</kbd> | Save with the name / save as untitled |
| Tag card | <kbd>Enter</kbd> / <kbd>Esc</kbd> | Save / skip |

On macOS, Chrome and Firefox use <kbd>⌘</kbd> in place of <kbd>Ctrl</kbd>. To pick another panel shortcut, use `chrome://extensions/shortcuts` in Chromium browsers, or **Manage Extension Shortcuts** from the gear on `about:addons` in Firefox.

## Privacy

- Your stickers and tags are stored only in your browser, in the extension's own storage.
- No account, no server, no analytics. Sti-Key makes no network requests of its own; stickers are sent and downloaded by WhatsApp Web over its normal connection.
- Back up your library now and then: uninstalling Sti-Key deletes its storage.

The full [privacy policy](PRIVACY.md) explains what Sti-Key reads on WhatsApp Web and why.

### Permissions

| Permission | Why |
| --- | --- |
| Access to `web.whatsapp.com` | To add the sticker strip and `\save` to WhatsApp Web |
| `storage` | To remember your light or dark choice |
| `sidePanel` | To show the library in Chrome's side panel |

## Troubleshooting

**The strip doesn't open when I type `\tag`.** The tag has to be at the start of the message or after a space, and at least one sticker has to match. If you just installed or updated Sti-Key, reload the WhatsApp tab.

**"Sti-Key can't reach WhatsApp Web. Reload the WhatsApp tab."** The tab was open before Sti-Key loaded. Reload it.

**"WhatsApp Web changed, Sti-Key needs an update."** WhatsApp updated its web app in a way Sti-Key doesn't understand yet. Update Sti-Key, or [open an issue](https://github.com/Kishalll/sti-key/issues) if there's no fix yet.

**"Couldn't send: ..."** The reason after the colon comes from WhatsApp itself, for example a lost connection or an expired upload. Try again.

**A sticker was sent more than once.** This can happen right after updating or reloading Sti-Key while WhatsApp was open. Reload the WhatsApp tab once.

**"Can't tell which message you're replying to"**, or the reply changed. Close the reply bar, open Reply on the message again, then send.

**The keyboard shortcut does nothing.** Another extension or the browser already uses it. Set a different one (see [Keyboard shortcuts](#keyboard-shortcuts)).

**The panel stays open on other tabs in Firefox.** Firefox doesn't allow extensions to close the sidebar on their own. Use the **Close** button, the ✕, or the shortcut.

## Limits

- WhatsApp Web has to be open. Typing `\tag` on your phone does nothing.
- GIFs and videos can't be turned into stickers. Animated stickers come in through packs, `\save` or **From WhatsApp**.
- Animated stickers can't be reshaped or outlined; they're kept as they are.
- **This chat** only sees messages WhatsApp has loaded. Scroll up to include older stickers.

## How it works

Sti-Key adds a small script to WhatsApp Web that uses WhatsApp's own code to find the open chat, the message you're replying to, and to send or download stickers. That's why replies always land on the right message. It also means a WhatsApp Web update can occasionally break Sti-Key until it's updated; when that happens it tells you instead of failing silently.

## Disclaimer

Sti-Key is an independent, unofficial project. It is not affiliated with, endorsed by or connected to WhatsApp or Meta. "WhatsApp" is a trademark of its owner. Sti-Key relies on WhatsApp Web's internal code, which WhatsApp doesn't officially support for extensions. Use it on your own account, at your own risk.

## Contributing

Bug reports and pull requests are welcome. To work on Sti-Key:

```bash
cd client && npm install && cd ..
npm run dev    # rebuilds the panel and background script on every change
```

Load `extension/` as described above. After changing `content.js` or `page.js`, reload the extension and the WhatsApp tab. [CONTRIBUTING.md](CONTRIBUTING.md) explains how the pieces fit together.

## License

Copyright (C) 2026 Kishal

Sti-Key is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See [LICENSE](LICENSE) for the full text.
