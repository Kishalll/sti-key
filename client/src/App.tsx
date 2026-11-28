import { useEffect, useState } from "react";
import { Header, View } from "./components/Header";
import { LibraryTab } from "./components/LibraryTab";
import { ImporterTab } from "./components/ImporterTab";
import { WhatsAppTab } from "./components/WhatsAppTab";
import { PickerOverlay } from "./components/PickerOverlay";
import { ToastContainer } from "./components/ToastContainer";
import { useWebSocket } from "./hooks/useWebSocket";
import { useTheme } from "./hooks/useTheme";
import { useOnWhatsApp } from "./hooks/useOnWhatsApp";
import { ElsewhereView } from "./components/ElsewhereView";

export function App() {
  const [view, setView] = useState<View>("library");
  const [libraryVersion, setLibraryVersion] = useState(0);
  const {
    status,
    qrDataUrl,
    activePicker,
    toasts,
    refreshStatus,
    notify,
    selectSticker,
    cancelPicker,
    dismissToast,
  } = useWebSocket();
  const { theme, toggle: toggleTheme } = useTheme();
  const onWhatsApp = useOnWhatsApp();

  // A "\save" from chat adds a sticker, so reload the library
  const lastToast = toasts[toasts.length - 1];
  useEffect(() => {
    if (lastToast?.status === "success") setLibraryVersion((v) => v + 1);
  }, [lastToast?.id]);

  if (!onWhatsApp) return <ElsewhereView />;

  return (
    <div className="min-h-screen flex flex-col bg-bg text-fg font-sans">
      <Header view={view} onViewChange={setView} status={status} theme={theme} onToggleTheme={toggleTheme} />

      <main className="flex-1">
        {view === "library" && (
          <LibraryTab
            version={libraryVersion}
            linked={status === "connected"}
            onLink={() => setView("link")}
            onNotify={notify}
          />
        )}
        {view === "import" && (
          <ImporterTab onStickerAdded={() => setLibraryVersion((v) => v + 1)} onDone={() => setView("library")} />
        )}
        {view === "link" && (
          <WhatsAppTab status={status} qrDataUrl={qrDataUrl} onRefresh={refreshStatus} />
        )}
      </main>

      {activePicker && (
        <PickerOverlay picker={activePicker} onSelect={selectSticker} onCancel={cancelPicker} />
      )}

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export default App;
