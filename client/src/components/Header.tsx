import React from "react";
import { ArrowLeft, Moon, Sticker, Sun } from "lucide-react";
import { LOGO } from "../logo";

export type View = "library" | "import";

interface HeaderProps {
  view: View;
  onViewChange: (view: View) => void;
  theme: "light" | "dark";
  onToggleTheme: (origin: { x: number; y: number }) => void;
}

// The browser already shows "Sti-Key" above the panel, so the library view skips its own title
const titles: Record<Exclude<View, "library">, string> = {
  import: "Add stickers",
};

export const Header: React.FC<HeaderProps> = ({ view, onViewChange, theme, onToggleTheme }) => {
  const dark = theme === "dark";

  return (
    <header className="sticky top-0 z-30 h-16 px-3 flex items-center gap-2 bg-panel">
      {view === "library" ? (
        <>
          <img src={LOGO} alt="" className="w-8 h-8 -ml-0.5" />
          <span className="text-[17px] font-bold tracking-[-0.01em]">Sti-Key</span>
          <span className="flex-1" />
          <button
            type="button"
            onClick={() => onViewChange("import")}
            className="flex items-center gap-1.5 h-9 pl-2.5 pr-3.5 rounded-full bg-accent-soft text-accent-soft-fg text-[14px] font-medium hover:brightness-95 active:scale-[0.98] transition"
          >
            <Sticker className="w-[18px] h-[18px]" />
            Add
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            onClick={() => onViewChange("library")}
            className="p-2 -ml-1 rounded-full text-muted hover:bg-hover hover:text-fg"
            aria-label="Back to library"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-[16px] font-medium">{titles[view]}</h1>
          <div className="flex-1" />
        </>
      )}

      <button
        type="button"
        role="switch"
        aria-checked={dark}
        aria-label="Dark mode"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          onToggleTheme({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
        }}
        className="relative flex items-center justify-between w-[52px] h-7 px-1.5 rounded-full bg-hover text-muted"
      >
        <Sun className="w-3.5 h-3.5" />
        <Moon className="w-3.5 h-3.5" />
        <span
          className={`absolute top-0.5 left-0.5 grid place-items-center w-6 h-6 rounded-full bg-raised text-fg shadow-[0_1px_3px_rgba(var(--shadow),0.3)] transition-transform duration-200 ease-out ${
            dark ? "translate-x-6" : ""
          }`}
        >
          {dark ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
        </span>
      </button>
    </header>
  );
};
