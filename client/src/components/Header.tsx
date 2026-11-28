import React from "react";
import { ArrowLeft, Plus } from "lucide-react";
import { WhatsAppStatus } from "../types";

export type View = "library" | "import" | "link";

interface HeaderProps {
  view: View;
  onViewChange: (view: View) => void;
  status: WhatsAppStatus;
}

const statusInfo: Record<WhatsAppStatus, { label: string; dot: string }> = {
  connected: { label: "Linked", dot: "bg-accent" },
  qr_ready: { label: "Scan QR", dot: "bg-warn" },
  disconnected: { label: "Offline", dot: "bg-danger" },
};

const titles: Record<View, string> = {
  library: "Sti-Key",
  import: "Add stickers",
  link: "WhatsApp",
};

export const Header: React.FC<HeaderProps> = ({ view, onViewChange, status }) => {
  const info = statusInfo[status];

  return (
    <header className="sticky top-0 z-30 h-14 px-3 flex items-center gap-2 bg-panel">
      {view !== "library" && (
        <button
          type="button"
          onClick={() => onViewChange("library")}
          className="p-2 -ml-1 rounded-full text-muted hover:bg-hover hover:text-fg"
          aria-label="Back to library"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
      )}

      <h1 className={`flex-1 text-[16px] font-semibold ${view === "library" ? "pl-1" : ""}`}>
        {titles[view]}
      </h1>

      {view !== "link" && (
        <button
          type="button"
          onClick={() => onViewChange("link")}
          className="flex items-center gap-1.5 h-8 pl-2.5 pr-3 rounded-full text-[13px] text-muted hover:bg-hover hover:text-fg"
          aria-label={`WhatsApp status: ${info.label}`}
        >
          <span className={`w-2 h-2 rounded-full ${info.dot}`} />
          {info.label}
        </button>
      )}

      {view === "library" && (
        <button
          type="button"
          onClick={() => onViewChange("import")}
          className="p-2 rounded-full text-muted hover:bg-hover hover:text-fg"
          aria-label="Add stickers"
          title="Add stickers"
        >
          <Plus className="w-5 h-5" />
        </button>
      )}
    </header>
  );
};
