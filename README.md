# Sti-Key

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6.svg?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React_19-20232A.svg?logo=react&logoColor=61DAFB)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite_6-646CFF.svg?logo=vite&logoColor=white)](https://vite.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS_v4-06B6D4.svg?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-1B8755.svg)](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
[![Chrome 111+](https://img.shields.io/badge/Chrome-111%2B-4285F4.svg?logo=googlechrome&logoColor=white)](https://www.google.com/chrome/)
[![Firefox 128+](https://img.shields.io/badge/Firefox-128%2B-FF7139.svg?logo=firefoxbrowser&logoColor=white)](https://www.mozilla.org/firefox/)

A browser extension that makes WhatsApp Web stickers quick to use. Give your stickers short tags, then type `\tag` in any chat to send one. It runs entirely in your browser: no server, no account, nothing to keep running.

Works in Chromium browsers (Chrome, Edge, Brave, 111+) and Firefox (128+), on Windows, macOS and Linux.

## What it does

- **Send by tag.** Type `\cat` in the message box and a strip of matching stickers opens above it. Enter, Tab or a click sends; arrows move, Esc closes. Works mid-sentence too (`lol \cat`), only the tag is removed.
- **Replies just work.** Open Reply on any message, then send a sticker. It goes out as a reply to that exact message, in DMs, groups and your own chat.
- **Save stickers from chat.** Reply to a sticker with `\save` or `\save my_tag`. The text is never sent. Without a tag a small popup asks for a name; skip it and you get `untitled1`, `untitled2`, ...
- **Side panel library.** Click the toolbar icon on a WhatsApp Web tab, or press **Ctrl+Shift+.** (period) (change it under `chrome://extensions/shortcuts` or Firefox's Manage Extension Shortcuts). Search, rename and delete stickers, or click one to send it to the open chat.
- **Make stickers from images.** Add a PNG, JPG or WebP and cut it to a shape: whole, freehand, square, circle or rectangle, with an optional white outline. The result is a 512x512 WebP under WhatsApp's 100 KB limit.
- **Import packs.** `.wastickers` and `.zip` packs, animated stickers included, kept exactly as they are.
- **Bring in your WhatsApp stickers.** Under Add stickers, pull your WhatsApp favourites, recent stickers or every sticker in the open chat into Sti-Key. Import them all at once or tag them one by one; stickers you already have are skipped.
- **Back up and restore.** Add stickers > Back up library saves every sticker and tag in one `.json` file. Drop that file back in to restore, on any browser; stickers you already have are skipped.
- **Matches WhatsApp.** Same colors and font, follows WhatsApp's light or dark mode, with a toggle in the panel.

## Install

```bash
git clone <repo-url> sti-key
cd sti-key/client && npm install && cd ..
npm run build
```

Then load the `extension/` folder:

- **Chrome / Edge / Brave:** open `chrome://extensions`, turn on Developer mode, click **Load unpacked** and pick `extension/`.
- **Firefox:** open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and pick `extension/manifest.json`.

Reload any open WhatsApp Web tab afterwards.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Rebuilds the side panel and background script into `extension/dashboard/` on every change. Reload the extension, and the WhatsApp tab after content script changes, to see them. |
| `npm run build` | Type checks and builds once. |

## Moving from the old server version

The pre-2.0 version kept stickers in `storage/` next to a Node server. Export them once and import the file:

```bash
node scripts/export-library.mjs   # writes sti-key-backup.json
```

In the panel: **Add stickers**, pick `sti-key-backup.json`. Importing the same file twice adds the stickers twice. The old server was a linked device on your phone: unlink it in WhatsApp under Settings > Linked devices, and delete `storage/auth_info/`.

## How it works

```text
extension/
├── manifest.json     MV3, works in Chromium and Firefox
├── page.js           runs inside WhatsApp Web's page: open chat, reply target, sending, downloading
├── content.js        the \tag strip, \save, status messages; talks to page.js with window messages
├── content.css       picker styles, built on WhatsApp's own CSS variables
└── dashboard/        built from client/: side panel and background script

client/src/
├── background.ts     answers content.js from the library, limits the panel to WhatsApp tabs
├── stickerDb.ts      the library in IndexedDB: search, add, rename, delete
├── makeSticker.ts    image to sticker on a canvas (shapes, outline, size limit)
├── App.tsx           side panel
└── components/       library grid, importer, shape cropper, header, toasts
```

Sending and saving use WhatsApp Web's own internal code: the open chat, the message in the reply bar, its sticker sender and media download. That is what makes replies exact, and it is also the risk. A WhatsApp Web update can rename those internals; when that happens Sti-Key says "WhatsApp Web changed, Sti-Key needs an update" instead of failing silently.

Automating WhatsApp Web like this is not officially supported by WhatsApp. Use it for your own account.

## Limits

- WhatsApp Web has to be open. Typing `\tag` on your phone does nothing.
- GIF and video files can't be turned into stickers. Animated stickers come in through packs or `\save`.
- Animated stickers can't be reshaped, they're stored as they are.

See [CONTRIBUTING.md](CONTRIBUTING.md) for how the pieces fit together.

## License

Copyright (C) 2026 Kishal

Sti-Key is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See [LICENSE](LICENSE) for the full text.
