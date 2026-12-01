import { useCallback, useEffect, useState } from "react";
import { Header, View } from "./components/Header";
import { LibraryTab } from "./components/LibraryTab";
import { ImporterTab } from "./components/ImporterTab";
import { ToastContainer } from "./components/ToastContainer";
import { useTheme } from "./hooks/useTheme";
import { useOnWhatsApp } from "./hooks/useOnWhatsApp";
import { ElsewhereView } from "./components/ElsewhereView";
import { ToastMessage } from "./types";

const ext = (globalThis as any).browser ?? (globalThis as any).chrome;

export function App() {
  const [view, setView] = useState<View>("library");
  const [libraryVersion, setLibraryVersion] = useState(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const { theme, toggle: toggleTheme } = useTheme();
  const onWhatsApp = useOnWhatsApp();

  const notify = useCallback((status: ToastMessage["status"], message: string) => {
    const toast: ToastMessage = { id: `${Date.now()}-${Math.random()}`, status, message };
    setToasts((prev) => [...prev, toast]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== toast.id)), 4000);
  }, []);

  // A \save in WhatsApp adds a sticker through the background script
  useEffect(() => {
    const onMessage = (msg: { type?: string }) => {
      if (msg?.type === "LIBRARY_CHANGED") setLibraryVersion((v) => v + 1);
    };
    ext?.runtime?.onMessage.addListener(onMessage);
    return () => ext?.runtime?.onMessage.removeListener(onMessage);
  }, []);

  if (!onWhatsApp) return <ElsewhereView />;

  return (
    <div className="min-h-screen flex flex-col bg-bg text-fg font-sans">
      <Header view={view} onViewChange={setView} theme={theme} onToggleTheme={toggleTheme} />

      <main className="flex-1">
        {view === "library" && (
          <LibraryTab version={libraryVersion} onNotify={notify} onAdd={() => setView("import")} />
        )}
        {view === "import" && (
          <ImporterTab
            onStickerAdded={() => setLibraryVersion((v) => v + 1)}
            onDone={() => setView("library")}
            onNotify={notify}
          />
        )}
      </main>

      <ToastContainer toasts={toasts} onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))} />
    </div>
  );
}

export default App;
