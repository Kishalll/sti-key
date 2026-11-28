import React, { useState, useEffect, useRef } from "react";
import { Search, Film, Pencil, Trash2, X, Check, ChevronDown } from "lucide-react";
import { StickerRecord, TagIndexStats } from "../types";
import { SERVER } from "../config";
import { sendToOpenChat } from "../sendToChat";

interface LibraryTabProps {
  version: number;
  linked: boolean;
  onLink: () => void;
  onNotify: (status: "success" | "error", message: string) => void;
}

export const LibraryTab: React.FC<LibraryTabProps> = ({ version, linked, onLink, onNotify }) => {
  const [stickers, setStickers] = useState<StickerRecord[]>([]);
  const [stats, setStats] = useState<TagIndexStats>({ totalStickers: 0, uniqueTags: 0 });
  const [search, setSearch] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [offline, setOffline] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTag, setEditingTag] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  // A press that only closes an open rename or delete confirm must not also send
  const cancelOnly = useRef(false);

  // A pending "Delete" stays until the next press anywhere, which cancels it
  useEffect(() => {
    if (!confirmDeleteId) return;
    const cancel = (e: MouseEvent) => {
      if (!(e.target as Element).closest?.("[data-confirm-delete]")) setConfirmDeleteId(null);
    };
    document.addEventListener("mousedown", cancel);
    return () => document.removeEventListener("mousedown", cancel);
  }, [confirmDeleteId]);

  // The panel scrolls as a page, show the arrow while there's grid left under the fold
  useEffect(() => {
    const check = () => setMoreBelow(scrollY + innerHeight < document.documentElement.scrollHeight - 24);
    check();
    addEventListener("scroll", check, { passive: true });
    addEventListener("resize", check);
    return () => {
      removeEventListener("scroll", check);
      removeEventListener("resize", check);
    };
  }, [stickers]);

  const fetchStickers = async (query = "") => {
    try {
      const url = query
        ? `${SERVER}/api/stickers?search=${encodeURIComponent(query)}`
        : `${SERVER}/api/stickers`;
      const res = await fetch(url);
      const data = await res.json();
      setStickers(data.stickers || []);
      setStats(data.stats || { totalStickers: 0, uniqueTags: 0 });
      setOffline(false);
    } catch (err) {
      console.error("Failed to load stickers", err);
      setOffline(true);
    } finally {
      setLoaded(true);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => fetchStickers(search), 200);
    return () => clearTimeout(timer);
  }, [search, version]);

  const handleSaveRename = async (id: string) => {
    if (!editingTag.trim()) return;
    try {
      const res = await fetch(`${SERVER}/api/stickers/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tag: editingTag }),
      });
      if (res.ok) {
        const updated = await res.json();
        setStickers((prev) => prev.map((s) => (s.id === id ? updated : s)));
        setEditingId(null);
      }
    } catch (err) {
      console.error("Failed to rename tag", err);
    }
  };

  // Progress and "Sent" show above WhatsApp's chat bar, the panel only reports what stopped it
  const handleSend = async (sticker: StickerRecord) => {
    try {
      await sendToOpenChat(sticker.id);
    } catch (err: any) {
      onNotify("error", err.message);
    }
  };

  // Side panels can't show confirm(), so delete takes a second click
  const handleDelete = async (id: string) => {
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    try {
      const res = await fetch(`${SERVER}/api/stickers/${id}`, { method: "DELETE" });
      if (res.ok) {
        setStickers((prev) => prev.filter((s) => s.id !== id));
        setStats((prev) => ({ ...prev, totalStickers: Math.max(0, prev.totalStickers - 1) }));
      }
    } catch (err) {
      console.error("Failed to delete sticker", err);
    } finally {
      setConfirmDeleteId(null);
    }
  };

  return (
    <div className="pb-6">
      <div className="sticky top-16 z-20 bg-bg px-3 pt-2 pb-2">
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tags"
            aria-label="Search tags"
            className="w-full h-9 rounded-lg bg-panel pl-10 pr-9 text-[14px] text-fg placeholder:text-muted focus:outline-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-full text-muted hover:text-fg"
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        {loaded && !offline && (
          <p className="mt-2 px-1 text-[13px] text-muted tabular-nums">
            {search
              ? `${stickers.length} match${stickers.length === 1 ? "" : "es"}`
              : `${stats.totalStickers} stickers, ${stats.uniqueTags} tags`}
          </p>
        )}
      </div>

      {!linked && !offline && (
        <button
          type="button"
          onClick={onLink}
          className="mx-3 mb-2 w-[calc(100%-1.5rem)] text-left rounded-lg bg-panel px-3 py-2.5 text-[13px] text-muted hover:bg-hover"
        >
          WhatsApp isn't linked, so <span className="text-fg">\tags</span> won't send.{" "}
          <span className="text-accent-text font-medium">Link now</span>
        </button>
      )}

      {offline ? (
        <div className="px-6 pt-16 text-center">
          <p className="text-[16px] font-medium">Can't reach the Sti-Key server</p>
          <p className="mt-1 text-[13px] text-muted">
            Start it with <code className="text-fg">npm run dev</code>, it should be on port 3001.
          </p>
          <button
            type="button"
            onClick={() => fetchStickers(search)}
            className="mt-4 h-9 px-4 rounded-full bg-accent text-accent-fg text-[13px] font-medium"
          >
            Try again
          </button>
        </div>
      ) : loaded && stickers.length === 0 ? (
        <div className="px-6 pt-16 text-center">
          <p className="text-[16px] font-medium">
            {search ? `Nothing tagged "${search}"` : "No stickers yet"}
          </p>
          <p className="mt-1 text-[13px] text-muted">
            {search
              ? "Try a shorter tag, matches include prefixes and substrings."
              : "Add some with the Add stickers button, or reply \save to a sticker in any chat."}
          </p>
        </div>
      ) : (
        <ul className="px-2 grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-1">
          {stickers.map((sticker) => {
            const isEditing = editingId === sticker.id;
            const confirming = confirmDeleteId === sticker.id;
            return (
              <li
                key={sticker.id}
                className="group relative rounded-xl p-1.5 hover:bg-panel focus-within:bg-panel"
              >
                <button
                  type="button"
                  onMouseDown={() => {
                    cancelOnly.current = Boolean(editingId || confirmDeleteId);
                  }}
                  onClick={() => {
                    if (cancelOnly.current) {
                      cancelOnly.current = false;
                      setEditingId(null);
                      setConfirmDeleteId(null);
                      return;
                    }
                    if (!isEditing) handleSend(sticker);
                  }}
                  disabled={isEditing}
                  title={`Send \\${sticker.tag} to the open chat`}
                  aria-label={`Send \\${sticker.tag}`}
                  className="relative w-full aspect-square flex items-center justify-center rounded-lg cursor-pointer active:scale-95 transition-transform disabled:cursor-default"
                >
                  <img
                    src={`${SERVER}/stickers/${sticker.file_path}`}
                    alt={sticker.tag}
                    className="max-w-full max-h-full object-contain"
                    loading="lazy"
                  />
                  {Boolean(sticker.is_animated) && (
                    <Film
                      className="absolute bottom-0.5 left-0.5 w-3.5 h-3.5 text-muted"
                      aria-label="Animated"
                    />
                  )}
                </button>

                {isEditing ? (
                  <div className="mt-1 flex items-center h-7 rounded-full bg-bg pl-2.5 pr-0.5 ring-1 ring-accent">
                    <span className="text-[13px] text-muted">\</span>
                    <input
                      type="text"
                      value={editingTag}
                      onChange={(e) => setEditingTag(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleSaveRename(sticker.id);
                        if (e.key === "Escape") setEditingId(null);
                      }}
                      onBlur={() => setEditingId(null)}
                      autoFocus
                      aria-label="New tag"
                      spellCheck={false}
                      className="w-full min-w-0 h-full bg-transparent text-[13px] text-fg outline-none focus-visible:outline-none"
                    />
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleSaveRename(sticker.id)}
                      className="grid place-items-center w-6 h-6 rounded-full bg-accent text-accent-fg"
                      aria-label="Save tag"
                    >
                      <Check className="w-3.5 h-3.5" strokeWidth={2.5} />
                    </button>
                  </div>
                ) : (
                  <p className="mt-1 text-center text-[13px] text-muted truncate" title={`\\${sticker.tag}`}>
                    \{sticker.tag}
                  </p>
                )}

                {!isEditing && (
                  <div
                    className={`absolute top-1 right-1 flex gap-0.5 rounded-full bg-bg shadow-[0_1px_3px_rgba(var(--shadow),0.2)] transition-opacity ${
                      confirming ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                    }`}
                  >
                    {!confirming && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(sticker.id);
                          setEditingTag(sticker.tag);
                        }}
                        className="p-1.5 rounded-full text-muted hover:text-fg"
                        aria-label={`Rename \\${sticker.tag}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDelete(sticker.id)}
                      data-confirm-delete={confirming || undefined}
                      className={`rounded-full ${
                        confirming
                          ? "px-2 py-1 bg-danger text-white text-[11px] font-medium"
                          : "p-1.5 text-muted hover:text-danger"
                      }`}
                      aria-label={confirming ? "Confirm delete" : `Delete \\${sticker.tag}`}
                    >
                      {confirming ? "Delete" : <Trash2 className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {moreBelow && (
        <button
          type="button"
          onClick={() => scrollBy({ top: innerHeight * 0.75, behavior: "smooth" })}
          aria-label="Show more stickers"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-20 grid place-items-center w-10 h-10 rounded-full bg-raised text-muted shadow-[0_1px_3px_rgba(var(--shadow),0.3),0_2px_8px_rgba(var(--shadow),0.15)] hover:text-fg rise"
        >
          <ChevronDown className="w-5 h-5" />
        </button>
      )}
    </div>
  );
};
