# Contributing to Sti-Key

Sti-Key is a Manifest V3 extension with no backend. The side panel and background script are a React + Vite + Tailwind app in `client/`, built into `extension/dashboard/`. The two content scripts in `extension/` are plain JavaScript and load as they are.

## Setup

```bash
cd client && npm install && cd ..
npm run dev        # rebuild on change
```

Load `extension/` unpacked (see the README). After changing `page.js` or `content.js`, reload the extension **and** press F5 in the WhatsApp tab: Firefox re-injects content scripts into open tabs, and the page-world script only goes away on a page reload.

## The pieces

### page.js (runs in WhatsApp's page, `world: "MAIN"`)

The only file that touches WhatsApp Web's internals, through `window.require`:

| Need | WhatsApp module |
| --- | --- |
| Open chat | `WAWebCollections.Chat`, the model with `active` |
| Message in the reply bar | `chat.composeQuotedMsg` |
| Send a sticker | `WAWebMediaOpaqueData.createFromData`, `WAWebPrepRawMedia.prepRawMedia(..., { asSticker: true })`, then `sendToChat({ chat, options: { quotedMsg } })` |
| Send result | `messageSendResult` compared with `WAWebSendMsgResultAction.SendMsgResult.OK` |
| `\save` download | `WAWebDownloadManager.downloadManager.downloadAndMaybeDecrypt` |

Things that bit us:

- Message keys have no `_serialized` (chat ids do). Use `String(msg.id)`.
- `downloadAndMaybeDecrypt` needs `mimetype` and a `downloadQpl` logger object; a no-op Proxy is fine.
- `sendToChat` retries uploads itself. Wait for its result, never put a timer on it.
- Each injected copy of `page.js` would answer every request, so a new copy fires `stikey-page-dispose` to switch older ones off. `content.js` does the same with `stikey-content-dispose`.

If a module name stops resolving, `need()` throws "WhatsApp Web changed, Sti-Key needs an update". Start there after a WhatsApp update.

### content.js (isolated content script)

The `\tag` strip, the `\save` flow and the status pill above the chat bar. It asks `page.js` for the context (open chat and reply), then asks it to send. It never guesses from the page: before sending, `page.js` checks the chat and the reply are still the ones from the context call.

Requests to `page.js` go over `window.postMessage` tagged `stikey` / `stikey-page`. Only the quick `context` request has a timeout (5 s, to spot a missing `page.js`).

### Background script (`client/src/background.ts`)

Serves content.js from the library: `SEARCH_STICKERS`, `GET_STICKER_DATA`, `SAVE_STICKER`. Sticker bytes travel as data URLs because runtime messages are JSON. It also limits the panel to WhatsApp tabs (Chrome side panel options; Firefox shows `ElsewhereView` instead, since it can't close its sidebar without a click).

### Library (`client/src/stickerDb.ts`)

IndexedDB database `sti-key`, store `stickers`: `{ id, tag, isAnimated, size, createdAt, blob }`. Tags are trimmed, lowercased, spaces to underscores. Search order: exact tag, then prefix, then substring, newest first in each.

### Making stickers (`client/src/makeSticker.ts`)

Still images only. The chosen area is fitted into 512x512 (inset 14 px when outlined), clipped to the shape, outlined by stamping the silhouette in a ring and painting it white, then encoded as WebP, lowering quality until it fits 100 KB. Animated WebP files are stored untouched.

## Style

- Keep the WhatsApp look: colors come from the WDS tokens in `client/src/index.css` (panel) and WhatsApp's own `--WDS-*` variables (content.css).
- Roboto Variable, WhatsApp's type scale (16/14/13/11).
- Comments explain why, not what.
