import React, { useState, useEffect, useRef } from "react";
import { Search, Film, Pencil, Trash2, X, Check, ChevronDown } from "lucide-react";
import { allStickers, deleteSticker, renameSticker, searchStickers, type Sticker } from "../stickerDb";
import { LOGO } from "../logo";
import { sendToOpenChat } from "../whatsappTab";

interface LibraryTabProps {
  version: number;
  onNotify: (status: "success" | "error", message: string) => void;
  onAdd: () => void;
}

const ext = (globalThis as any).browser ?? (globalThis as any).chrome;
const KEY_NAMES: Record<string, string> = { Period: ".", Comma: ",", Space: "Space" };

export const LibraryTab: React.FC<LibraryTabProps> = ({ version, onNotify, onAdd }) => {
  const [stickers, setStickers] = useState<Sticker[]>([]);
  const [stats, setStats] = useState({ totalStickers: 0, uniqueTags: 0 });
  const [search, setSearch] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTag, setEditingTag] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  const [tagCounts, setTagCounts] = useState<[string, number][]>([]);
  const [showTags, setShowTags] = useState(false);
  const [shortcut, setShortcut] = useState<string[]>([]);

  // Show the shortcut the browser actually has, so the hint stays right after a rebind
  useEffect(() => {
    ext?.commands?.getAll?.().then((cmds: { name: string; shortcut?: string }[]) => {
      const keys = cmds.find((c) => c.name === "_execute_action")?.shortcut;
      if (keys) setShortcut(keys.split("+").map((k) => KEY_NAMES[k] ?? k));
    });
  }, []);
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
      setStickers(await searchStickers(query));
      const counts = new Map<string, number>();
      for (const s of await allStickers()) counts.set(s.tag, (counts.get(s.tag) ?? 0) + 1);
      setTagCounts([...counts].sort((a, b) => a[0].localeCompare(b[0])));
      setStats({ totalStickers: [...counts.values()].reduce((a, b) => a + b, 0), uniqueTags: counts.size });
    } catch (err: any) {
      onNotify("error", `Couldn't read your library: ${err.message}`);
    } finally {
      setLoaded(true);
    }
  };

  // Stickers are blobs in IndexedDB, show them through object URLs and free those when they go
  useEffect(() => {
    const next = Object.fromEntries(stickers.map((s) => [s.id, URL.createObjectURL(s.blob)]));
    setUrls(next);
    return () => Object.values(next).forEach(URL.revokeObjectURL);
  }, [stickers]);

  useEffect(() => {
    const timer = setTimeout(() => fetchStickers(search), 200);
    return () => clearTimeout(timer);
  }, [search, version]);

  const handleSaveRename = async (id: string) => {
    if (!editingTag.trim()) return;
    try {
      const updated = await renameSticker(id, editingTag);
      setStickers((prev) => prev.map((s) => (s.id === id ? updated : s)));
      setEditingId(null);
    } catch (err: any) {
      onNotify("error", err.message);
    }
  };

  // Progress and "Sent" show above WhatsApp's chat bar, the panel only reports what stopped it
  const handleSend = async (sticker: Sticker) => {
    try {
      await sendToOpenChat(sticker);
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
      await deleteSticker(id);
      fetchStickers(search);
    } catch (err: any) {
      onNotify("error", `Couldn't delete: ${err.message}`);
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
        {loaded && stats.totalStickers > 0 && (
          <>
            <button
              type="button"
              onClick={() => setShowTags(!showTags)}
              aria-expanded={showTags}
              className="mt-2 w-full flex items-center gap-3 rounded-xl bg-panel pl-2.5 pr-3 py-2 text-left hover:bg-hover transition-colors"
            >
              <img src={LOGO} alt="" className="w-9 h-9 flex-none" />
              <span className="flex-1 min-w-0">
                <span className="block text-[14px] tabular-nums truncate">
                  {search
                    ? `${stickers.length} match${stickers.length === 1 ? "" : "es"} for \\${search}`
                    : `${stats.totalStickers} stickers · ${stats.uniqueTags} tags`}
                </span>
                <span className="flex items-center gap-1 text-[12px] text-muted">
                  {showTags ? "Hide tags" : "See all tags"}
                  {shortcut.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span> open with
                      {shortcut.map((k) => (
                        <kbd key={k} className="px-1 rounded border border-line text-[11px] font-sans leading-4">
                          {k}
                        </kbd>
                      ))}
                    </>
                  )}
                </span>
              </span>
              <ChevronDown className={`w-4 h-4 text-muted transition-transform ${showTags ? "rotate-180" : ""}`} />
            </button>
            {showTags && (
              <div className="mt-2 flex flex-wrap gap-1.5 max-h-44 overflow-y-auto rise" aria-label="All tags">
                {tagCounts.map(([tag, count]) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => {
                      setSearch(tag);
                      setShowTags(false);
                    }}
                    className="h-7 px-2.5 rounded-full bg-panel text-[13px] hover:bg-accent-soft hover:text-accent-soft-fg transition-colors"
                  >
                    \{tag} <span className="text-muted tabular-nums">{count}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {loaded && stickers.length === 0 ? (
        <div className="px-6 pt-12 flex flex-col items-center text-center rise">
          <img src={LOGO} alt="" className="w-24 h-24 -rotate-6" />
          <p className="mt-4 text-[16px] font-medium">
            {search ? `Nothing tagged "${search}"` : "No stickers yet"}
          </p>
          <p className="mt-1 text-[13px] text-muted">
            {search
              ? "Try a shorter tag, matches include prefixes and substrings."
              : "Add a pack or an image, or reply \\save to a sticker in any chat."}
          </p>
          <button
            type="button"
            onClick={onAdd}
            className="mt-4 h-9 px-4 rounded-full bg-accent text-accent-fg text-[14px] font-medium hover:brightness-110"
          >
            Add stickers
          </button>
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
                    src={urls[sticker.id]}
                    alt={sticker.tag}
                    className="max-w-full max-h-full object-contain"
                    loading="lazy"
                  />
                  {sticker.isAnimated && (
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

      {/* The mascot peeks up from the corner while there's more grid below, and scrolls on click */}
      {moreBelow && (
        <button
          type="button"
          onClick={() => scrollBy({ top: innerHeight * 0.75, behavior: "smooth" })}
          aria-label="Show more stickers"
          className="group fixed right-3 bottom-0 z-20 flex items-end gap-1 translate-y-3 hover:translate-y-0 focus-visible:translate-y-0 transition-transform duration-200 motion-reduce:transition-none rise"
        >
          <span className="mb-10 whitespace-nowrap rounded-xl rounded-br-sm bg-raised px-2.5 py-1 text-[12px] text-fg shadow-[0_1px_4px_rgba(var(--shadow),0.3)]">
            More below
          </span>
          <img src={LOGO} alt="" className="w-14 h-14 -rotate-12 group-hover:rotate-0 transition-transform duration-200 motion-reduce:transition-none" />
        </button>
      )}
    </div>
  );
};
