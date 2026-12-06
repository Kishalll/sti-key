# Contributing to Sti-Key

Thanks for helping out. Sti-Key is a Manifest V3 extension with no backend: the side panel and background script are a React + Vite + Tailwind app in `client/`, built into `extension/dashboard/`, and the two content scripts in `extension/` are plain JavaScript that load as they are.

## Setup

You need:

- A desktop browser: Chrome, Edge, Brave or another Chromium browser (version 114 or newer), or Firefox 142 or newer
- [Node.js](https://nodejs.org/) 18 or newer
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

### Work on it

```bash
npm run dev        # rebuilds the panel and background script on every change
```

After a change:

| You changed                                                     | Do this                                                         |
| --------------------------------------------------------------- | --------------------------------------------------------------- |
| Panel or background (`client/src`)                            | Reload the extension                                            |
| `content.js`, `page.js`, `content.css`, `manifest.json` | Reload the extension **and** press F5 in the WhatsApp tab |

The F5 matters: Firefox re-injects content scripts into open tabs, and `page.js` lives in WhatsApp's own page, so an old copy only goes away with a page reload.

`npm run build` type checks and builds once, `npm test` runs the unit tests.

## Project layout

```text
extension/
├── manifest.json        MV3, one manifest for Chromium and Firefox
├── page.js              runs inside WhatsApp Web's page; the only file that uses WhatsApp's internals
├── content.js           the \tag strip, \save, status messages; relays the panel's requests
├── content.css          picker styles, built on WhatsApp's own --WDS-* variables
├── icons/               the Sticky Key logo: icon.svg (full), icon-small.svg (16/32 px), PNG sizes
└── dashboard/           build output, git-ignored

client/src/
├── background.ts        answers content.js from the library, keeps the panel to WhatsApp tabs
├── stickerDb.ts         the library in IndexedDB, hashing, backups
├── makeSticker.ts       still image to sticker on a canvas
├── whatsappTab.ts       panel to WhatsApp tab: send a sticker, export WhatsApp's stickers
├── logo.ts              path to extension/icons/icon.svg, used by every logo spot in the panel
├── App.tsx              side panel shell: views, toasts, library refresh
├── components/          Header, LibraryTab, ImporterTab, ShapeCropper, ToastContainer, ElsewhereView
├── hooks/               useTheme (light/dark + the reveal animation), useOnWhatsApp (is this tab WhatsApp?)
└── index.css            WhatsApp's WDS colors for both themes, Roboto Variable
```

## How the pieces talk

```text
side panel ──tabs.sendMessage──▶ content.js ──window.postMessage──▶ page.js ──▶ WhatsApp Web
     ▲                              │
     └──── LIBRARY_CHANGED ─── background.ts ◀──runtime.sendMessage──┘
```

| From → to               | Message                                                     | What it does                                                                                                        |
| ------------------------ | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| content.js → page.js    | `context`                                                 | Open chat id and the message in the reply bar. The only request with a timeout (5 s), to spot a missing `page.js` |
| content.js → page.js    | `send`                                                    | Sends sticker bytes to that chat, quoting that reply                                                                |
| content.js → page.js    | `download-quoted`                                         | Downloads the replied sticker for `\save`                                                                         |
| content.js → page.js    | `sticker-sources`, `list-stickers`, `export-sticker`  | Counts, lists and downloads WhatsApp's favourite, recent and in-chat stickers                                       |
| content.js → background | `SEARCH_STICKERS`, `GET_STICKER_DATA`, `SAVE_STICKER` | Strip results, sticker bytes, storing a `\save`                                                                   |
| panel → content.js      | `PANEL_SEND`                                              | Sends a sticker clicked in the panel, through the same path as `\tag`                                             |
| panel → content.js      | `PANEL_EXPORT`                                            | Relays the three export requests above. content.js only lets those three through                                    |
| background → panel      | `LIBRARY_CHANGED`                                         | A `\save` added a sticker, the panel reloads the library                                                          |

Runtime messages are JSON, so sticker files cross them as data URLs. Window messages between content.js and page.js carry `ArrayBuffer`s directly.

## The pieces

### page.js (WhatsApp's page, `world: "MAIN"`)

Everything that touches WhatsApp goes through `need()`, a wrapper around `window.require`:

| Need                        | WhatsApp code                                                                                                                                                |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Open chat                   | `WAWebCollections.Chat`, the model with `active`                                                                                                         |
| Message in the reply bar    | `chat.composeQuotedMsg`                                                                                                                                    |
| Send a sticker              | `WAWebMediaOpaqueData.createFromData`, `WAWebPrepRawMedia.prepRawMedia(..., { asSticker: true })`, then `sendToChat({ chat, options: { quotedMsg } })` |
| Send result                 | `messageSendResult` compared with `WAWebSendMsgResultAction.SendMsgResult.OK`                                                                            |
| Download a sticker          | `WAWebDownloadManager.downloadManager.downloadAndMaybeDecrypt`                                                                                             |
| Favourite / recent stickers | `WAWebCollections.FavoriteSticker`, `WAWebCollections.RecentStickerMD` (each entry wraps a `.sticker`)                                                 |
| Stickers in a chat          | `chat.msgs`, messages with `type === "sticker"`                                                                                                          |

Before sending, `send` checks the chat and the reply are still the ones from the `context` call, so a chat switch mid-send can't misdirect a sticker.

Things that bit us:

- Message keys have no `_serialized` (chat ids do). Use `String(msg.id)`.
- `downloadAndMaybeDecrypt` needs `mimetype` and a `downloadQpl` logger object; a no-op Proxy is fine.
- `sendToChat` retries uploads itself and resolves with the outcome. Wait for it, never put a timer on it.
- Recent stickers carry no `directPath`. `listStickers` finds the same file among favourites or chat messages by `filehash`.
- Count distinct `filehash`es, not messages: the same sticker sent twice is one sticker.
- Each injected copy of `page.js` would answer every request, so a new copy fires `stikey-page-dispose` to switch older ones off. `content.js` does the same with `stikey-content-dispose`.
- Stickers sent in a row show up as `grouped-sticker--…` rows in the page. Never read message ids from the DOM; use the models.

When a module name stops resolving, `need()` throws "WhatsApp Web changed, Sti-Key needs an update". Start there after a WhatsApp update.

### content.js (isolated content script)

- **The strip:** opens on `\tag` at the start of the message or after a space, closes on Esc, a click elsewhere or a chat switch. Picking a sticker removes only the typed tag.
- **`\save`:** Enter on a `\save` message is caught before WhatsApp sends it. It downloads the replied sticker through `page.js` and stores it via the background script, asking for a name when none was typed.
- **The panel relay:** `PANEL_SEND` and `PANEL_EXPORT`, see the table above.
- **Theme:** reports WhatsApp's mode (the `dark` class on `<body>`) to `storage.local` as `waTheme`.

### Background script (`background.ts`)

Serves content.js from the library and broadcasts `LIBRARY_CHANGED` after a `\save`. It also keeps the panel to WhatsApp tabs: per-tab side panel options in Chrome. Firefox can't close its sidebar without a user action, so the panel shows `ElsewhereView` instead.

### Library (`stickerDb.ts`)

IndexedDB database `sti-key`, store `stickers`: `{ id, tag, isAnimated, size, createdAt, blob }`.

- Tags are trimmed, lowercased, spaces to underscores. The strip only triggers on letters, numbers, `_` and `-`.
- Search order: exact tag, then prefix, then substring, newest first within each.
- `fileHash` is base64 SHA-256, the same format as WhatsApp's `filehash`. Exports and restores compare against it to skip duplicates, mostly before downloading anything.
- Backup file (`backupFile`, read back by the importer):

  ```json
  { "app": "sti-key", "version": 1, "exportedAt": "2026-12-01T10:00:00.000Z",
    "stickers": [{ "tag": "cat", "createdAt": 1796100000000, "data": "<base64 WebP>" }] }
  ```

### Making stickers (`makeSticker.ts`)

Still images only. The chosen area is fitted into 512×512 (inset 14 px when outlined), clipped to the shape, outlined by stamping the silhouette in a ring and painting it white, then encoded as WebP with the quality lowered until it fits 100 KB.

`isReadySticker` keeps a file that already meets WhatsApp's rules (512×512 WebP, at most 100 KB) byte for byte when the shape is Whole with no outline. Re-encoding it would change its hash and break duplicate detection. Animated WebP files are always stored untouched.

### The panel

`App.tsx` switches between the library and the Add screen, and shows `ElsewhereView` on non-WhatsApp tabs. The theme follows `waTheme` unless the header switch set `themePref`; picking WhatsApp's own mode clears `themePref` again. Every logo spot loads `extension/icons/icon.svg` through `logo.ts`, so changing the logo means changing that one file.

## Testing

### Unit tests

```bash
npm test
```

They run in about a second with Vitest, in Node, so no browser or WhatsApp is needed:

| File | Covers |
| --- | --- |
| `client/test/stickerDb.test.ts` | Tag rules, search order, `untitledN` names, rename and delete, file hashes, the backup format |
| `client/test/importFiles.test.ts` | Pack filters and junk skipping, suggested tags, restoring backups and skipping duplicates |
| `client/test/page.test.ts` | The real `page.js` against a fake WhatsApp: exact replies, chat-switch and reply-change guards, every send result, `\save` and export downloads, the "WhatsApp Web changed" message, older copies switching off |
| `client/test/background.test.ts` | Strip search, sticker data, storing `\save`, the Chrome and Firefox panel setup |

The library tests use `fake-indexeddb`; `page.test.ts` runs in jsdom with a stand-in `window.require`. When you fix a bug, add a test that fails without the fix.

### Browser tests

```bash
cd client && npx playwright install chromium   # once
cd .. && npm run test:e2e
```

Playwright loads the packaged Chrome build (`dist/chrome`) into Chromium. `web.whatsapp.com` is answered by `client/e2e/fake-whatsapp.html` and every other web request is blocked, so nothing is ever sent. `chat.spec.ts` covers the strip, replies and `\save`; `panel.spec.ts` covers the library, making stickers, backups and From WhatsApp. The panel runs in a tab, since Playwright can't open the real side panel.

`npm run lint:ext` runs Mozilla's `web-ext lint`. Playwright can't load extensions into Firefox, so that's the only automated Firefox check.

### Before a pull request

The tests use a stand-in for WhatsApp and only run in Chromium, so also run through what your change touches, in **both** Firefox and a Chromium browser:

- [ ] `\tag` send in a DM, a group and your own chat, including mid-sentence (`ok \tag`)
- [ ] Reply with a sticker to your own message and to someone else's, in a DM and a group
- [ ] Click a sticker in the panel, with and without an open reply
- [ ] `\save` with a name, without a name (popup), and on a message that isn't a sticker
- [ ] Add an image with each shape and the outline; import a `.wastickers` pack with an animated sticker
- [ ] From WhatsApp: Favourites, Recent and This chat, both Import all and Review one by one
- [ ] Back up, then restore the same file (everything should be skipped as a duplicate)
- [ ] Light and dark, following WhatsApp and with the switch

Use your own chats for testing, and avoid sending test stickers to other people.

## Debugging

- **content.js and page.js:** DevTools on the WhatsApp tab. Logs start with `[Sti-Key]`.
- **After a WhatsApp update:** in that console, try `window.require("WAWebCollections")` and the other modules in the table above to see which name changed.
- **Panel:** right-click inside it and choose Inspect (Chrome), or use `about:debugging` → Inspect (Firefox).
- **Background:** the "service worker" link on `chrome://extensions`, or `about:debugging` → Inspect in Firefox.

## Releasing

1. Bump `version` in `extension/manifest.json` (and `package.json`).
2. `npm test`, `npm run test:e2e` and `npm run lint:ext`.
3. `npm run package` builds `dist/sti-key-chrome-<version>.zip` and `dist/sti-key-firefox-<version>.zip`. Each has only the manifest keys its browser understands.
4. Upload each zip to its store and attach both to a GitHub Release. Mozilla also asks for the source, since the panel is bundled: upload the repository with the steps `cd client && npm ci && npm run package`.

Three `innerHTML` lint warnings come from React itself and are expected. Never change `gecko.id` after publishing: Firefox would treat it as a new extension with an empty library.

## Pull requests and bug reports

- Keep pull requests small and focused, and say in the description what you tested and where.
- Match the existing style: WhatsApp's colors (the WDS tokens in `index.css` and WhatsApp's own `--WDS-*` variables in `content.css`), Roboto Variable, WhatsApp's type scale (16/14/13/11). Comments explain why, not what.
- Contributions are licensed under GPL-3.0-or-later, like the rest of the project.
- Bug reports: include your browser and its version, what you did, and the exact text Sti-Key showed (for example "WhatsApp Web changed, Sti-Key needs an update").
