import React, { useState, useEffect, useRef } from "react";
import { UploadCloud, X, AlertCircle } from "lucide-react";
import { StagedItem, StickerRecord } from "../types";
import { SERVER } from "../config";

type FilterMode = "stickers_only" | "media_only" | "both";

const filterOptions: { value: FilterMode; label: string }[] = [
  { value: "stickers_only", label: "Stickers" },
  { value: "media_only", label: "Images & video" },
  { value: "both", label: "Both" },
];

interface ImporterTabProps {
  onStickerAdded: () => void;
  onDone: () => void;
}

export const ImporterTab: React.FC<ImporterTabProps> = ({ onStickerAdded, onDone }) => {
  const [filterMode, setFilterMode] = useState<FilterMode>("stickers_only");
  const [stagedQueue, setStagedQueue] = useState<StagedItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [currentTag, setCurrentTag] = useState("");
  const [fitMode, setFitMode] = useState<"fit" | "crop">("fit");
  const [isUploading, setIsUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [similarStickers, setSimilarStickers] = useState<StickerRecord[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const tagInputRef = useRef<HTMLInputElement>(null);

  const currentItem = stagedQueue[currentIndex];

  useEffect(() => {
    if (currentItem) {
      setCurrentTag(currentItem.suggestedTag || "");
      tagInputRef.current?.focus();
      tagInputRef.current?.select();
    }
  }, [currentIndex, stagedQueue]);

  useEffect(() => {
    if (!currentTag.trim()) {
      setSimilarStickers([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`${SERVER}/api/stickers?search=${encodeURIComponent(currentTag)}`);
        const data = await res.json();
        setSimilarStickers(data.stickers || []);
      } catch {
        setSimilarStickers([]);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [currentTag]);

  const handleFileUpload = async (file: File) => {
    setIsUploading(true);
    setErrorMsg(null);

    const isArchive = file.name.endsWith(".zip") || file.name.endsWith(".wastickers");
    const formData = new FormData();
    formData.append("file", file);

    try {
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
        formData.append("mode", "fit");
        const res = await fetch(`${SERVER}/api/stickers/upload`, { method: "POST", body: formData });
        if (!res.ok) throw new Error("Couldn't convert that file into a sticker.");
        onStickerAdded();
        onDone();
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

  const handleCommit = async () => {
    if (!currentItem) return;
    try {
      const res = await fetch(`${SERVER}/api/staging/commit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stagedId: currentItem.id, tag: currentTag.trim(), mode: fitMode }),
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
    if (!currentItem) return;
    try {
      await fetch(`${SERVER}/api/staging/${currentItem.id}`, { method: "DELETE" });
      advanceQueue();
    } catch (err) {
      console.error("Failed to skip item", err);
    }
  };

  if (!currentItem) {
    return (
      <div className="p-3 rise">
        <input
          type="file"
          ref={fileInputRef}
          onChange={(e) => e.target.files?.[0] && handleFileUpload(e.target.files[0])}
          accept=".zip,.wastickers,.webp,.png,.jpg,.jpeg,.gif,.mp4"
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
            .zip or .wastickers packs, or a single webp, png, gif or mp4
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

  const previewSrc = `${SERVER}/staging/${currentItem.filePath.split("/storage/staging/")[1]}`;

  return (
    <div className="p-3 rise" key={currentItem.id}>
      <div className="flex items-center justify-between px-1">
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
      </div>

      <div className="mt-2 relative aspect-square rounded-xl bg-panel flex items-center justify-center p-6">
        {currentItem.isAnimated ? (
          <video src={previewSrc} autoPlay loop muted playsInline className="max-w-full max-h-full object-contain" />
        ) : (
          <img src={previewSrc} alt="Staged sticker" className="max-w-full max-h-full object-contain" />
        )}
        <div className="absolute bottom-2 right-2 flex rounded-full bg-bg p-0.5 text-[13px]">
          {(["fit", "crop"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setFitMode(m)}
              aria-pressed={fitMode === m}
              className={`h-6 px-2.5 rounded-full capitalize ${
                fitMode === m ? "bg-accent text-accent-fg font-medium" : "text-muted"
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-1.5 px-1 text-[13px] text-muted truncate">{currentItem.fileName}</p>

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
            if (e.key === "Enter") handleCommit();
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
            {similarStickers.slice(0, 8).map((sim) => (
              <button
                key={sim.id}
                type="button"
                onClick={() => setCurrentTag(sim.tag)}
                className="flex-shrink-0 w-16 rounded-lg p-1 hover:bg-panel"
                title={`\\${sim.tag}`}
              >
                <img
                  src={`${SERVER}/stickers/${sim.file_path}`}
                  alt={sim.tag}
                  className="w-12 h-12 mx-auto object-contain"
                />
                <span className="block mt-0.5 text-[11px] text-muted truncate">\{sim.tag}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="mt-5 flex gap-2">
        <button
          type="button"
          onClick={handleCommit}
          className="flex-1 h-10 rounded-full bg-accent text-accent-fg text-[14px] font-medium hover:brightness-110"
        >
          Save
        </button>
        <button
          type="button"
          onClick={handleSkip}
          className="h-10 px-5 rounded-full text-[14px] text-accent-text font-medium hover:bg-panel"
        >
          Skip
        </button>
      </div>
      <p className="mt-2 text-center text-[13px] text-muted">Enter saves, Esc skips</p>
    </div>
  );
};
