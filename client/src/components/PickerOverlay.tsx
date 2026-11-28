import React, { useState, useEffect, useRef } from "react";
import { X } from "lucide-react";
import { ActivePicker } from "../types";
import { SERVER } from "../config";

interface PickerOverlayProps {
  picker: ActivePicker;
  onSelect: (triggerId: string, stickerId: string) => void;
  onCancel: (triggerId: string) => void;
}

// Shown when a .tag sent from another device matches several stickers
export const PickerOverlay: React.FC<PickerOverlayProps> = ({ picker, onSelect, onCancel }) => {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const stripRef = useRef<HTMLDivElement>(null);
  const candidates = picker.candidates || [];
  const selected = candidates[selectedIndex];

  useEffect(() => setSelectedIndex(0), [picker]);

  useEffect(() => {
    stripRef.current?.children[selectedIndex]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selectedIndex]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const len = candidates.length;
      if (len === 0) return;
      if (e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === "Tab") {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % len);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((prev) => (prev - 1 + len) % len);
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (selected) onSelect(picker.triggerId, selected.id);
      } else if (e.key === "Escape") {
        e.preventDefault();
        onCancel(picker.triggerId);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [candidates, selected, picker, onSelect, onCancel]);

  return (
    <div
      role="dialog"
      aria-label={`Pick a sticker for \\${picker.query}`}
      className="fixed inset-x-0 bottom-0 z-40 rounded-t-2xl bg-panel px-2 pt-2 pb-3 shadow-[0_-4px_16px_rgba(var(--shadow),0.18)] rise"
    >
      <div className="flex items-center justify-between px-2">
        <p className="text-[13px] text-muted">
          Pick for <span className="text-fg font-medium">\{picker.query}</span>
        </p>
        <button
          type="button"
          onClick={() => onCancel(picker.triggerId)}
          className="p-1.5 -mr-1 rounded-full text-muted hover:bg-hover hover:text-fg"
          aria-label="Cancel"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div ref={stripRef} className="mt-1 flex gap-1 overflow-x-auto pb-1">
        {candidates.map((stk, idx) => (
          <button
            key={stk.id}
            type="button"
            onClick={() => onSelect(picker.triggerId, stk.id)}
            onMouseEnter={() => setSelectedIndex(idx)}
            aria-label={`\\${stk.tag}`}
            aria-current={idx === selectedIndex}
            className={`flex-shrink-0 w-[72px] h-[72px] rounded-xl p-1.5 transition-colors ${
              idx === selectedIndex ? "bg-hover" : ""
            }`}
          >
            <img
              src={`${SERVER}/stickers/${stk.file_path}`}
              alt=""
              className="w-full h-full object-contain"
            />
          </button>
        ))}
      </div>

      <p className="mt-1 px-2 flex justify-between text-[13px] text-muted">
        <span className="text-fg truncate">\{selected?.tag}</span>
        <span>Enter sends, Esc closes</span>
      </p>
    </div>
  );
};
