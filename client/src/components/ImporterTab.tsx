import React, { useState, useEffect, useRef } from "react";
import { UploadCloud, X, AlertCircle, Image, Square, Circle, RectangleHorizontal, Lasso, ChevronRight } from "lucide-react";
import { ShapeCropper, type Shape, type CropResult } from "./ShapeCropper";
import { StagedItem } from "../types";
import { SERVER } from "../config";
import { addSticker, isAnimatedWebp, isWebp, searchStickers } from "../stickerDb";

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
  { value: "media_only", label: "Images & video" },
  { value: "both", label: "Both" },
];

interface ImporterTabProps {
  onStickerAdded: () => void;
  onDone: () => void;
  onNotify: (status: "success" | "error", message: string) => void;
}

// One-time move from the old server: a JSON file with every sticker as base64 WebP
async function importBackup(file: File): Promise<number> {
  let parsed: any;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    throw new Error("That file isn't valid JSON.");
  }
  if (parsed?.app !== "sti-key" || !Array.isArray(parsed.stickers)) throw new Error("That's not a Sti-Key backup file.");
  let added = 0;
  for (const item of parsed.stickers) {
    if (typeof item?.data !== "string") continue;
    const blob = await (await fetch(`data:image/webp;base64,${item.data}`)).blob();
    if (!(await isWebp(blob))) continue;
    await addSticker({
      blob,
      tag: typeof item.tag === "string" ? item.tag : "",
      isAnimated: await isAnimatedWebp(blob),
      createdAt: Number(item.createdAt) || undefined,
    });
    added++;
  }
  return added;
}

export const ImporterTab: React.FC<ImporterTabProps> = ({ onStickerAdded, onDone, onNotify }) => {
  const [filterMode, setFilterMode] = useState<FilterMode>("stickers_only");
  const [stagedQueue, setStagedQueue] = useState<StagedItem[]>([]);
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
  // A single picked file is tagged before it's uploaded, previewed from a local URL
  const [single, setSingle] = useState<{ file: File; url: string; isVideo: boolean } | null>(null);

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
    if (currentItem || single) {
      setCurrentTag(single ? "" : currentItem.suggestedTag || "");
      tagInputRef.current?.focus();
      tagInputRef.current?.select();
    }
  }, [currentIndex, stagedQueue, single]);

  useEffect(() => {
    if (single) return () => URL.revokeObjectURL(single.url);
  }, [single]);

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

    const isArchive = file.name.endsWith(".zip") || file.name.endsWith(".wastickers");
    const formData = new FormData();
    formData.append("file", file);

    try {
      if (file.name.toLowerCase().endsWith(".json")) {
        const added = await importBackup(file);
        onNotify("success", `Imported ${added} sticker${added === 1 ? "" : "s"}`);
        onStickerAdded();
        onDone();
        return;
      }
      if (isArchive) {
        formData.append("filterMode", filterMode);
        const res = await fetch(`${SERVER}/api/staging/upload-zip`, { method: "POST", body: formData });
        if (!res.ok) throw new Error("Couldn't unpack that archive.");
        const data = await res.json();
        if (data.items && data.items.length > 0) {
          setStagedQueue(data.items);
          setCurrentIndex(0);
        } else {
          setErrorMsg("Nothing in that archive matches the selected type. Try another filter.");
        }
      } else {
        setSingle({ file, url: URL.createObjectURL(file), isVideo: file.type.startsWith("video/") });
      }
    } catch (err: any) {
      setErrorMsg(
        err instanceof TypeError ? "Can't reach the Sti-Key server on port 3001." : err.message || "Upload failed."
      );
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const advanceQueue = () => {
    setStagedQueue((prev) => prev.filter((_, idx) => idx !== currentIndex));
    if (currentIndex >= stagedQueue.length - 1) setCurrentIndex(0);
  };

  const shapeFields = (): Record<string, string> => {
    const fields: Record<string, string> = { shape, outline: String(outline) };
    const a = cropResult.area;
    if (shape !== "whole" && a) {
      Object.assign(fields, {
        cropX: String(Math.round(a.x)),
        cropY: String(Math.round(a.y)),
        cropWidth: String(Math.round(a.width)),
        cropHeight: String(Math.round(a.height)),
      });
    }
    if (shape === "free" && cropResult.points) fields.points = JSON.stringify(cropResult.points);
    return fields;
  };

  const handleCommit = async () => {
    if (!currentTag.trim()) return;
    if (single) {
      setIsUploading(true);
      setErrorMsg(null);
      const formData = new FormData();
      formData.append("file", single.file);
      formData.append("tag", currentTag.trim());
      for (const [k, v] of Object.entries(shapeFields())) formData.append(k, v);
      try {
        const res = await fetch(`${SERVER}/api/stickers/upload`, { method: "POST", body: formData });
        if (!res.ok) throw new Error("Couldn't convert that file into a sticker.");
        setSingle(null);
        onStickerAdded();
        onDone();
      } catch (err: any) {
        setErrorMsg(err instanceof TypeError ? "Can't reach the Sti-Key server on port 3001." : err.message);
      } finally {
        setIsUploading(false);
      }
      return;
    }
    if (!currentItem) return;
    try {
      const res = await fetch(`${SERVER}/api/staging/commit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stagedId: currentItem.id, tag: currentTag.trim(), ...shapeFields() }),
      });
      if (res.ok) {
        onStickerAdded();
        advanceQueue();
      }
    } catch (err) {
      console.error("Failed to commit item", err);
    }
  };

  const handleSkip = async () => {
    if (single) {
      setSingle(null);
      setErrorMsg(null);
      return;
    }
    if (!currentItem) return;
    try {
      await fetch(`${SERVER}/api/staging/${currentItem.id}`, { method: "DELETE" });
      advanceQueue();
    } catch (err) {
      console.error("Failed to skip item", err);
    }
  };

  if (!currentItem && !single) {
    return (
      <div className="p-3 rise">
        <input
          type="file"
          ref={fileInputRef}
          onChange={(e) => e.target.files?.[0] && handleFileUpload(e.target.files[0])}
          accept=".zip,.wastickers,.webp,.png,.jpg,.jpeg,.gif,.mp4,.json"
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
          className={`w-full rounded-xl border-2 border-dashed px-4 py-10 text-center transition-colors ${
            dragging ? "border-accent bg-accent-soft" : "border-line hover:bg-panel"
          }`}
        >
          <UploadCloud className="w-7 h-7 mx-auto text-accent-text" />
          <p className="mt-3 text-[16px] font-medium">
            {isUploading ? "Unpacking..." : "Drop a pack or image here"}
          </p>
          <p className="mt-1 text-[13px] text-muted">
            .zip or .wastickers packs, a single webp, png, gif or mp4, or a Sti-Key backup (.json)
          </p>
        </button>

        <fieldset className="mt-5">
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

        {errorMsg && (
          <p className="mt-4 flex items-start gap-2 text-[13px] text-danger" role="alert">
            <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
            {errorMsg}
          </p>
        )}
      </div>
    );
  }

  const previewSrc = single ? single.url : `${SERVER}/staging/${currentItem.filePath.split("/storage/staging/")[1]}`;
  const isVideo = single ? single.isVideo : Boolean(currentItem.isAnimated);
  const fileName = single ? single.file.name : currentItem.fileName;
  const shapeReady = shape === "whole" || Boolean(cropResult.area && (shape !== "free" || cropResult.points));
  const canSave = Boolean(currentTag.trim()) && !isUploading && shapeReady;

  return (
    <div
      className="p-3 rise flex flex-col h-[calc(100dvh-4rem)]"
      key={single ? single.url : currentItem.id}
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
          isVideo={isVideo}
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
              onClick={() => {
                setShape(value);
                setCropResult({});
              }}
              className={`flex-shrink-0 flex items-center gap-1.5 h-8 px-3 rounded-full text-[13px] transition-colors ${
                shape === value ? "bg-accent-soft text-accent-soft-fg font-medium" : "bg-panel text-muted hover:text-fg"
              }`}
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
            {shape === "whole"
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
            onClick={() => setOutline(!outline)}
            className={`relative w-9 h-5 rounded-full transition-colors ${outline ? "bg-accent" : "bg-hover"}`}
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
