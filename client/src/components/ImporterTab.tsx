import React, { useState, useEffect, useRef } from "react";
import { UploadCloud, Download, X, AlertCircle, Image, Square, Circle, RectangleHorizontal, Lasso, ChevronRight } from "lucide-react";
import { ShapeCropper, type Shape, type CropResult } from "./ShapeCropper";
import { unzipSync } from "fflate";
import { addSticker, allStickers, backupFile, fileHash, isAnimatedWebp, isWebp, searchStickers } from "../stickerDb";
import { isReadySticker, makeSticker } from "../makeSticker";
import {
  downloadWhatsAppSticker,
  listWhatsAppStickers,
  stickerSourceCounts,
  type StickerSource,
} from "../whatsappTab";

const waSources: { value: StickerSource; label: string }[] = [
  { value: "favourites", label: "Favourites" },
  { value: "recent", label: "Recent" },
  { value: "chat", label: "This chat" },
];

type FilterMode = "stickers_only" | "media_only" | "both";

const shapeOptions: { value: Shape; label: string; Icon: typeof Image }[] = [
  { value: "whole", label: "Whole", Icon: Image },
  { value: "free", label: "Freehand", Icon: Lasso },
  { value: "square", label: "Square", Icon: Square },
  { value: "circle", label: "Circle", Icon: Circle },
  { value: "rect", label: "Rectangle", Icon: RectangleHorizontal },
];

const rectPresets = [
  { label: "4:3", value: 4 / 3 },
  { label: "3:4", value: 3 / 4 },
  { label: "16:9", value: 16 / 9 },
  { label: "9:16", value: 9 / 16 },
];

const filterOptions: { value: FilterMode; label: string }[] = [
  { value: "stickers_only", label: "Stickers" },
  { value: "media_only", label: "Images" },
  { value: "both", label: "Both" },
];

// One file waiting for its tag: a single pick or one entry of an unpacked pack
interface QueueItem {
  id: string;
  name: string;
  blob: Blob;
  isAnimated: boolean;
  suggestedTag: string;
}

const IMAGE_TYPES: Record<string, string> = { webp: "image/webp", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };
const extOf = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";

// Pack files named like WhatsApp exports ("STK-20240101-WA0001") make useless tags
function suggestTag(name: string): string {
  const base = name.replace(/^.*\//, "").replace(/\.[^.]+$/, "");
  if (/^(?:STK|IMG|VID)-\d{8}-WA\d+/i.test(base)) return "";
  return base.toLowerCase().replace(/[^a-z0-9_-]/g, "_").replace(/^_+|_+$/g, "");
}

async function toQueueItem(name: string, blob: Blob, suggestedTag: string): Promise<QueueItem> {
  return { id: crypto.randomUUID(), name, blob, suggestedTag, isAnimated: (await isWebp(blob)) && (await isAnimatedWebp(blob)) };
}

// .zip / .wastickers are plain zip files: WebP stickers (already WhatsApp-ready) plus tray icons
async function unpackPack(file: File, mode: FilterMode): Promise<QueueItem[]> {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
  } catch {
    throw new Error("Couldn't unpack that file, it isn't a valid zip.");
  }
  const wanted = (ext: string) =>
    mode === "stickers_only" ? ext === "webp" : mode === "media_only" ? ext !== "webp" && ext in IMAGE_TYPES : ext in IMAGE_TYPES;
  const items: QueueItem[] = [];
  for (const [path, data] of Object.entries(entries)) {
    const ext = extOf(path);
    if (path.endsWith("/") || path.includes("__MACOSX") || path.endsWith(".DS_Store") || !wanted(ext)) continue;
    items.push(await toQueueItem(path.split("/").pop()!, new Blob([data as Uint8Array<ArrayBuffer>], { type: IMAGE_TYPES[ext] }), suggestTag(path)));
  }
  return items;
}

interface ImporterTabProps {
  onStickerAdded: () => void;
  onDone: () => void;
  onNotify: (status: "success" | "error", message: string) => void;
}

// Sti-Key backup file: every sticker as base64 WebP (made by "Back up library", see backupFile)
async function importBackup(file: File): Promise<{ added: number; duplicates: number }> {
  let parsed: any;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    throw new Error("That file isn't valid JSON.");
  }
  if (parsed?.app !== "sti-key" || !Array.isArray(parsed.stickers)) throw new Error("That's not a Sti-Key backup file.");
  const known = new Set(await Promise.all((await allStickers()).map((s) => fileHash(s.blob))));
  let added = 0;
  let duplicates = 0;
  for (const item of parsed.stickers) {
    if (typeof item?.data !== "string") continue;
    const blob = await (await fetch(`data:image/webp;base64,${item.data}`)).blob();
    if (!(await isWebp(blob))) continue;
    const hash = await fileHash(blob);
    if (known.has(hash)) {
      duplicates++;
      continue;
    }
    known.add(hash);
    await addSticker({
      blob,
      tag: typeof item.tag === "string" ? item.tag : "",
      isAnimated: await isAnimatedWebp(blob),
      createdAt: Number(item.createdAt) || undefined,
    });
    added++;
  }
  return { added, duplicates };
}

export const ImporterTab: React.FC<ImporterTabProps> = ({ onStickerAdded, onDone, onNotify }) => {
  const [filterMode, setFilterMode] = useState<FilterMode>("stickers_only");
  const [stagedQueue, setStagedQueue] = useState<QueueItem[]>([]);
  const [fromPack, setFromPack] = useState(false);
  const [previewSrc, setPreviewSrc] = useState("");
  const [currentIndex, setCurrentIndex] = useState(0);
  const [currentTag, setCurrentTag] = useState("");
  const [shape, setShape] = useState<Shape>("whole");
  const [rectAspect, setRectAspect] = useState(4 / 3);
  const [outline, setOutline] = useState(false);
  const [cropResult, setCropResult] = useState<CropResult>({});
  const [isUploading, setIsUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [similarStickers, setSimilarStickers] = useState<{ id: string; tag: string; url: string }[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [waCounts, setWaCounts] = useState<Record<StickerSource, number> | null>(null);
  const [waError, setWaError] = useState<string | null>(null);
  const [waSource, setWaSource] = useState<StickerSource>("favourites");
  const [exporting, setExporting] = useState<{ done: number; total: number } | null>(null);
  const stopExport = useRef(false);
  const [backingUp, setBackingUp] = useState(false);

  const downloadBackup = async () => {
    setBackingUp(true);
    try {
      const { blob, count } = await backupFile();
      if (!count) throw new Error("Your library is empty, there's nothing to back up yet.");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `sti-key-backup-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      onNotify("success", `Backed up ${count} sticker${count === 1 ? "" : "s"}`);
    } catch (err: any) {
      onNotify("error", err.message || "Couldn't make the backup.");
    } finally {
      setBackingUp(false);
    }
  };

  // How many stickers each WhatsApp source has. The open chat and its messages change while this
  // screen is up, so keep asking.
  // shortcut: polls every 2 s, switch to change events from page.js if this ever shows up as load
  const onDropScreen = !stagedQueue.length && !exporting;
  useEffect(() => {
    if (!onDropScreen) return;
    let first = true;
    const refresh = () =>
      stickerSourceCounts()
        .then((counts) => {
          setWaCounts(counts);
          setWaError(null);
          // Start on a source that has stickers, and leave one that just emptied (another chat opened)
          setWaSource((current) =>
            counts[current] > 0 ? current : (waSources.find((src) => counts[src.value] > 0)?.value ?? current)
          );
          first = false;
        })
        .catch((err) => first && setWaError(err.message));
    refresh();
    const timer = setInterval(refresh, 2000);
    return () => clearInterval(timer);
  }, [onDropScreen]);

  // Pulls stickers out of WhatsApp Web, skipping ones already in the library (WhatsApp's file
  // hash matches ours, so most duplicates are skipped before they're even downloaded)
  const runExport = async (mode: "all" | "review") => {
    stopExport.current = false;
    setErrorMsg(null);
    setExporting({ done: 0, total: 0 });
    try {
      const { hashes, missing } = await listWhatsAppStickers(waSource);
      const known = new Set(await Promise.all((await allStickers()).map((s) => fileHash(s.blob))));
      const queue: QueueItem[] = [];
      let added = 0;
      let duplicates = 0;
      let failed = missing;
      for (let i = 0; i < hashes.length && !stopExport.current; i++) {
        setExporting({ done: i, total: hashes.length });
        if (known.has(hashes[i])) {
          duplicates++;
          continue;
        }
        let blob: Blob;
        try {
          blob = await downloadWhatsAppSticker(hashes[i]);
        } catch {
          failed++;
          continue;
        }
        const hash = await fileHash(blob);
        if (!(await isWebp(blob))) {
          failed++;
          continue;
        }
        if (known.has(hash)) {
          duplicates++;
          continue;
        }
        known.add(hash);
        const isAnimated = await isAnimatedWebp(blob);
        if (mode === "all") {
          await addSticker({ blob, isAnimated });
          added++;
        } else {
          queue.push({ id: crypto.randomUUID(), name: `WhatsApp sticker ${i + 1}`, blob, isAnimated, suggestedTag: "" });
        }
      }
      const newCount = mode === "all" ? added : queue.length;
      const summary = [
        newCount === 0
          ? "Nothing new"
          : mode === "all"
            ? `Imported ${added}`
            : `${queue.length} ready to tag`,
        duplicates && `${duplicates} already in your library`,
        failed && `${failed} couldn't be downloaded`,
        stopExport.current && "stopped early",
      ]
        .filter(Boolean)
        .join(", ");
      onNotify("success", summary);
      if (mode === "all" && added) {
        onStickerAdded();
        onDone();
      } else if (queue.length) {
        setFromPack(true);
        setStagedQueue(queue);
        setCurrentIndex(0);
      }
    } catch (err: any) {
      setErrorMsg(err.message || "Couldn't get stickers from WhatsApp.");
    } finally {
      setExporting(null);
    }
  };

  const fileInputRef = useRef<HTMLInputElement>(null);
  const tagInputRef = useRef<HTMLInputElement>(null);
  const shapesRef = useRef<HTMLDivElement>(null);
  const [moreShapes, setMoreShapes] = useState(false);

  // Arrow on the shape row while some chips are still off to the right
  const checkShapes = () => {
    const el = shapesRef.current;
    setMoreShapes(Boolean(el && el.scrollLeft + el.clientWidth < el.scrollWidth - 4));
  };
  useEffect(() => {
    checkShapes();
    addEventListener("resize", checkShapes);
    return () => removeEventListener("resize", checkShapes);
  });

  const currentItem = stagedQueue[currentIndex];

  useEffect(() => {
    if (!currentItem) return;
    setCurrentTag(currentItem.suggestedTag);
    // Animated stickers are kept exactly as they are, the browser can't reshape their frames
    if (currentItem.isAnimated) {
      setShape("whole");
      setOutline(false);
    }
    tagInputRef.current?.focus();
    tagInputRef.current?.select();
    const url = URL.createObjectURL(currentItem.blob);
    setPreviewSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [currentItem?.id]);

  useEffect(() => {
    if (!currentTag.trim()) {
      setSimilarStickers([]);
      return;
    }
    let urls: string[] = [];
    const timer = setTimeout(async () => {
      const found = (await searchStickers(currentTag)).slice(0, 8);
      const items = found.map((s) => ({ id: s.id, tag: s.tag, url: URL.createObjectURL(s.blob) }));
      urls = items.map((i) => i.url);
      setSimilarStickers(items);
    }, 200);
    return () => {
      clearTimeout(timer);
      urls.forEach(URL.revokeObjectURL);
    };
  }, [currentTag]);

  const handleFileUpload = async (file: File) => {
    setIsUploading(true);
    setErrorMsg(null);
    const ext = extOf(file.name);
    try {
      if (ext === "json") {
        const { added, duplicates } = await importBackup(file);
        const parts = [added ? `Imported ${added} sticker${added === 1 ? "" : "s"}` : "Nothing new"];
        if (duplicates) parts.push(`${duplicates} already in your library`);
        onNotify("success", parts.join(", "));
        onStickerAdded();
        onDone();
      } else if (ext === "zip" || ext === "wastickers") {
        const items = await unpackPack(file, filterMode);
        if (!items.length) throw new Error("Nothing in that pack matches the selected type. Try another filter.");
        setFromPack(true);
        setStagedQueue(items);
        setCurrentIndex(0);
      } else if (ext in IMAGE_TYPES) {
        setFromPack(false);
        setStagedQueue([await toQueueItem(file.name, file, "")]);
        setCurrentIndex(0);
      } else {
        throw new Error("Pick a pack (.zip, .wastickers), an image (.png, .jpg, .webp) or a Sti-Key backup.");
      }
    } catch (err: any) {
      setErrorMsg(err.message || "Couldn't add that file.");
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const advanceQueue = () => {
    const remaining = stagedQueue.filter((_, idx) => idx !== currentIndex);
    setStagedQueue(remaining);
    if (currentIndex >= remaining.length) setCurrentIndex(0);
    if (!remaining.length && !fromPack) onDone();
  };

  const handleCommit = async () => {
    if (!currentItem || !currentTag.trim()) return;
    setIsUploading(true);
    setErrorMsg(null);
    try {
      const keepAsIs =
        currentItem.isAnimated || (shape === "whole" && !outline && (await isReadySticker(currentItem.blob)));
      const blob = keepAsIs
        ? currentItem.blob
        : await makeSticker(currentItem.blob, { shape, area: cropResult.area, points: cropResult.points, outline });
      await addSticker({ blob, tag: currentTag, isAnimated: currentItem.isAnimated });
      onStickerAdded();
      advanceQueue();
    } catch (err: any) {
      setErrorMsg(err.message || "Couldn't make that sticker.");
    } finally {
      setIsUploading(false);
    }
  };

  const handleSkip = () => {
    setErrorMsg(null);
    advanceQueue();
  };

  if (!currentItem) {
    return (
      <div className="p-3 rise flex flex-col h-[calc(100dvh-4rem)] overflow-y-auto">
        <input
          type="file"
          ref={fileInputRef}
          onChange={(e) => e.target.files?.[0] && handleFileUpload(e.target.files[0])}
          accept=".zip,.wastickers,.webp,.png,.jpg,.jpeg,.json"
          className="hidden"
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const file = e.dataTransfer.files?.[0];
            if (file) handleFileUpload(file);
          }}
          disabled={isUploading}
          className={`w-full flex-1 min-h-28 flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-4 text-center transition-colors ${
            dragging ? "border-accent bg-accent-soft" : "border-line hover:bg-panel"
          }`}
        >
          <UploadCloud className="w-7 h-7 text-accent-text flex-none" />
          <p className="mt-2 text-[16px] font-medium">
            {isUploading ? "Unpacking..." : "Drop a pack or image here"}
          </p>
          <p className="mt-1 text-[13px] text-muted">
            .zip or .wastickers packs, a png, jpg or webp image, or a Sti-Key backup (.json)
          </p>
        </button>

        <fieldset className="mt-4 flex-none">
          <legend className="px-1 text-[13px] text-muted">From packs, import</legend>
          <div className="mt-2 flex gap-1.5">
            {filterOptions.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setFilterMode(opt.value)}
                aria-pressed={filterMode === opt.value}
                className={`h-8 px-3 rounded-full text-[13px] transition-colors ${
                  filterMode === opt.value
                    ? "bg-accent-soft text-accent-soft-fg font-medium"
                    : "bg-panel text-muted hover:text-fg"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </fieldset>

        <section className="mt-4 flex-none" aria-labelledby="wa-export">
          <h3 id="wa-export" className="px-1 text-[13px] text-muted">
            From WhatsApp
          </h3>
          {waError ? (
            <p className="mt-2 px-1 text-[13px] text-muted">{waError}</p>
          ) : (
            <>
              <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="WhatsApp sticker source">
                {waSources.map((src) => {
                  const count = waCounts?.[src.value];
                  return (
                    <button
                      key={src.value}
                      type="button"
                      role="radio"
                      aria-checked={waSource === src.value}
                      disabled={!count || Boolean(exporting)}
                      onClick={() => setWaSource(src.value)}
                      className={`h-8 px-3 rounded-full text-[13px] transition-colors disabled:opacity-40 ${
                        waSource === src.value
                          ? "bg-accent-soft text-accent-soft-fg font-medium"
                          : "bg-panel text-muted hover:text-fg"
                      }`}
                    >
                      {src.label} <span className="tabular-nums">{count ?? "…"}</span>
                    </button>
                  );
                })}
              </div>

              {exporting ? (
                <div className="mt-3 flex items-center gap-3 px-1">
                  <div className="flex-1 h-1.5 rounded-full bg-panel overflow-hidden" role="progressbar" aria-valuenow={exporting.done} aria-valuemax={exporting.total}>
                    <div
                      className="h-full bg-accent transition-[width]"
                      style={{ width: exporting.total ? `${(exporting.done / exporting.total) * 100}%` : "0%" }}
                    />
                  </div>
                  <span className="text-[13px] text-muted tabular-nums">
                    {exporting.total ? `${exporting.done} of ${exporting.total}` : "Finding stickers..."}
                  </span>
                  <button
                    type="button"
                    onClick={() => (stopExport.current = true)}
                    className="h-8 px-3 rounded-full text-[13px] text-accent-text font-medium hover:bg-panel"
                  >
                    Stop
                  </button>
                </div>
              ) : (
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    disabled={!waCounts?.[waSource]}
                    onClick={() => runExport("all")}
                    className="flex-1 h-9 rounded-full bg-accent text-accent-fg text-[13px] font-medium hover:brightness-110 disabled:bg-hover disabled:text-disabled"
                  >
                    Import all
                  </button>
                  <button
                    type="button"
                    disabled={!waCounts?.[waSource]}
                    onClick={() => runExport("review")}
                    className="flex-1 h-9 rounded-full bg-panel text-[13px] font-medium hover:bg-hover disabled:text-disabled"
                  >
                    Review one by one
                  </button>
                </div>
              )}
              <p className="mt-2 px-1 text-[12px] text-muted">
                "Import all" names them untitled1, untitled2... Stickers you already have are skipped.
              </p>
            </>
          )}
        </section>

        <section className="mt-4 flex-none" aria-labelledby="backup">
          <h3 id="backup" className="px-1 text-[13px] text-muted">
            Backup
          </h3>
          <button
            type="button"
            onClick={downloadBackup}
            disabled={backingUp}
            className="mt-2 w-full h-9 rounded-full bg-panel text-[13px] font-medium inline-flex items-center justify-center gap-2 hover:bg-hover disabled:text-disabled"
          >
            <Download className="w-4 h-4" />
            {backingUp ? "Packing your stickers..." : "Back up library (.json)"}
          </button>
          <p className="mt-2 px-1 text-[12px] text-muted">
            Saves every sticker and tag in one file. To restore, drop that file in the box above.
          </p>
        </section>

        {errorMsg && (
          <p className="mt-4 flex-none flex items-start gap-2 text-[13px] text-danger" role="alert">
            <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
            {errorMsg}
          </p>
        )}
      </div>
    );
  }

  const single = !fromPack;
  const fileName = currentItem.name;
  const shapeReady = shape === "whole" || Boolean(cropResult.area && (shape !== "free" || cropResult.points));
  const canSave = Boolean(currentTag.trim()) && !isUploading && shapeReady;

  return (
    <div
      className="p-3 rise flex flex-col h-[calc(100dvh-4rem)]"
      key={currentItem.id}
    >
      <div className="flex items-center justify-between px-1 h-7">
        {single ? (
          <p className="text-[13px] text-muted">Give your new sticker a tag</p>
        ) : (
          <>
            <p className="text-[13px] text-muted tabular-nums">
              {currentIndex + 1} of {stagedQueue.length}
            </p>
            <button
              type="button"
              onClick={() => setStagedQueue([])}
              className="flex items-center gap-1 h-7 px-2 -mr-1 rounded-full text-[13px] text-muted hover:bg-panel hover:text-fg"
            >
              <X className="w-3.5 h-3.5" />
              Discard rest
            </button>
          </>
        )}
      </div>

      <div className="mt-2 flex-1 min-h-40">
        <ShapeCropper
          key={`${previewSrc}-${shape}-${rectAspect}`}
          src={previewSrc}
          shape={shape}
          rectAspect={rectAspect}
          onChange={setCropResult}
        />
      </div>

      <div className="relative mt-3">
        <div
          ref={shapesRef}
          onScroll={checkShapes}
          className="flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          role="radiogroup"
          aria-label="Sticker shape"
        >
          {shapeOptions.map(({ value, label, Icon }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={shape === value}
              disabled={currentItem.isAnimated && value !== "whole"}
              onClick={() => {
                setShape(value);
                setCropResult({});
              }}
              className={`flex-shrink-0 flex items-center gap-1.5 h-8 px-3 rounded-full text-[13px] transition-colors ${
                shape === value ? "bg-accent-soft text-accent-soft-fg font-medium" : "bg-panel text-muted hover:text-fg"
              } disabled:opacity-40 disabled:hover:text-muted`}
            >
              <Icon className="w-4 h-4" />
              {label}
            </button>
          ))}
        </div>
        {moreShapes && (
          <button
            type="button"
            onClick={() => shapesRef.current?.scrollBy({ left: 140, behavior: "smooth" })}
            aria-label="More shapes"
            className="absolute right-0 inset-y-0 w-12 flex items-center justify-end bg-gradient-to-l from-bg from-40% to-transparent text-muted hover:text-fg"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      <div className="mt-2 flex items-center justify-between gap-2 min-h-8">
        {shape === "rect" ? (
          <div className="flex gap-1" role="radiogroup" aria-label="Rectangle proportions">
            {rectPresets.map((p) => (
              <button
                key={p.label}
                type="button"
                role="radio"
                aria-checked={rectAspect === p.value}
                onClick={() => setRectAspect(p.value)}
                className={`h-7 px-2.5 rounded-full text-[13px] tabular-nums ${
                  rectAspect === p.value ? "bg-hover text-fg font-medium" : "text-muted hover:text-fg"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        ) : (
          <p className="px-1 text-[13px] text-muted">
            {currentItem.isAnimated
              ? "Animated stickers are kept as they are"
              : shape === "whole"
              ? "Whole picture, clear space around it"
              : shape === "free"
                ? "Outside your line turns clear"
                : "Drag to move, scroll to zoom"}
          </p>
        )}
        <label className="flex items-center gap-2 text-[13px] text-muted cursor-pointer select-none flex-shrink-0">
          White outline
          <button
            type="button"
            role="switch"
            aria-checked={outline}
            disabled={currentItem.isAnimated}
            onClick={() => setOutline(!outline)}
            className={`relative w-9 h-5 rounded-full transition-colors disabled:opacity-40 ${outline ? "bg-accent" : "bg-hover"}`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow-[0_1px_2px_rgba(var(--shadow),0.3)] transition-transform ${
                outline ? "translate-x-4" : ""
              }`}
            />
          </button>
        </label>
      </div>
      <p className="mt-1.5 px-1 text-[13px] text-muted truncate">{fileName}</p>

      <label className="block mt-4 px-1 text-[13px] text-muted" htmlFor="stage-tag">
        Tag
      </label>
      <div className="mt-1 flex items-center rounded-lg bg-panel px-3 focus-within:ring-2 focus-within:ring-accent">
        <span className="text-accent-text font-medium">\</span>
        <input
          id="stage-tag"
          ref={tagInputRef}
          type="text"
          value={currentTag}
          onChange={(e) => setCurrentTag(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && canSave) handleCommit();
            if (e.key === "Escape") handleSkip();
          }}
          placeholder="cat_laugh"
          className="flex-1 h-10 bg-transparent pl-0.5 text-[16px] text-fg placeholder:text-muted focus:outline-none"
        />
      </div>

      {similarStickers.length > 0 && (
        <div className="mt-3">
          <p className="px-1 text-[13px] text-muted">Already in your library, tap to reuse the tag</p>
          <div className="mt-1.5 flex gap-1 overflow-x-auto pb-1">
            {similarStickers.map((sim) => (
              <button
                key={sim.id}
                type="button"
                onClick={() => setCurrentTag(sim.tag)}
                className="flex-shrink-0 w-16 rounded-lg p-1 hover:bg-panel"
                title={`\\${sim.tag}`}
              >
                <img
                  src={sim.url}
                  alt={sim.tag}
                  className="w-12 h-12 mx-auto object-contain"
                />
                <span className="block mt-0.5 text-[11px] text-muted truncate">\{sim.tag}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {errorMsg && (
        <p className="mt-3 flex items-start gap-2 text-[13px] text-danger" role="alert">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          {errorMsg}
        </p>
      )}

      <div className="mt-5 flex gap-2">
        <button
          type="button"
          onClick={handleCommit}
          disabled={!canSave}
          className="flex-1 h-10 rounded-full bg-accent text-accent-fg text-[14px] font-medium hover:brightness-110 disabled:bg-hover disabled:text-disabled disabled:hover:brightness-100"
        >
          {isUploading ? "Saving..." : "Save"}
        </button>
        <button
          type="button"
          onClick={handleSkip}
          className="h-10 px-5 rounded-full text-[14px] text-accent-text font-medium hover:bg-panel"
        >
          {single ? "Cancel" : "Skip"}
        </button>
      </div>
      <p className="mt-2 text-center text-[13px] text-muted">
        {!shapeReady
          ? "Draw the shape first"
          : currentTag.trim()
            ? "Enter saves"
            : "Type a tag to save"}
        , Esc {single ? "cancels" : "skips"}
      </p>
    </div>
  );
};
