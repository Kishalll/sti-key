import { useEffect, useState } from "react";

const ext = (globalThis as any).browser ?? (globalThis as any).chrome;
const WHATSAPP = "https://web.whatsapp.com/";

// Whether this window's active tab is WhatsApp Web. Outside the extension (no tabs API) assume yes
export function useOnWhatsApp(): boolean {
  const [onWhatsApp, setOnWhatsApp] = useState(true);

  useEffect(() => {
    if (!ext?.tabs) return;
    const check = async () => {
      const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
      setOnWhatsApp(Boolean(tab?.url?.startsWith(WHATSAPP)));
    };
    check();
    const onUpdated = (_id: number, info: { url?: string; status?: string }) => {
      if (info.url || info.status === "complete") check();
    };
    ext.tabs.onActivated.addListener(check);
    ext.tabs.onUpdated.addListener(onUpdated);
    ext.windows?.onFocusChanged.addListener(check);
    return () => {
      ext.tabs.onActivated.removeListener(check);
      ext.tabs.onUpdated.removeListener(onUpdated);
      ext.windows?.onFocusChanged.removeListener(check);
    };
  }, []);

  return onWhatsApp;
}

export async function goToWhatsApp(): Promise<void> {
  const [tab] = await ext.tabs.query({ url: `${WHATSAPP}*` });
  if (!tab) {
    await ext.tabs.create({ url: WHATSAPP });
    return;
  }
  await ext.tabs.update(tab.id, { active: true });
  await ext.windows?.update(tab.windowId, { focused: true });
}

// Firefox only allows closing the sidebar from a click, which this is
export function closePanel(): void {
  if (ext?.sidebarAction) ext.sidebarAction.close();
  else window.close();
}
