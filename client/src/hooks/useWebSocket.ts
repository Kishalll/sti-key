import { useState, useEffect, useRef, useCallback } from "react";
import { WhatsAppStatus, ActivePicker, ToastMessage } from "../types";
import { SERVER, WS_URL } from "../config";

// HTTP fallback so the status is right even when the socket can't connect
async function fetchStatus() {
  const res = await fetch(`${SERVER}/api/whatsapp/status`);
  return (await res.json()) as { status: WhatsAppStatus; qrDataUrl: string | null };
}

export function useWebSocket() {
  const [status, setStatus] = useState<WhatsAppStatus>("disconnected");
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [activePicker, setActivePicker] = useState<ActivePicker | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const wsRef = useRef<WebSocket | null>(null);

  const refreshStatus = useCallback(async () => {
    try {
      const s = await fetchStatus();
      setStatus(s.status);
      setQrDataUrl(s.qrDataUrl);
    } catch {
      // Server down, the library view already says so
    }
  }, []);

  useEffect(() => {
    let unmounted = false;
    let reconnectTimeout: any;

    function connect() {
      if (unmounted) return;
      refreshStatus();
      const ws = new WebSocket(WS_URL);
      wsRef.current = ws;

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === "WA_STATUS") {
            setStatus(data.status);
            setQrDataUrl(data.qrDataUrl);
          } else if (data.type === "PICKER_OPEN") {
            setActivePicker({
              triggerId: data.triggerId,
              query: data.query,
              candidates: data.candidates || [],
            });
          } else if (data.type === "PICKER_CLOSE") {
            setActivePicker((prev) => (prev?.triggerId === data.triggerId ? null : prev));
          } else if (data.type === "TOAST_NOTIFY") {
            const newToast: ToastMessage = {
              id: `${Date.now()}-${Math.random()}`,
              status: data.status,
              message: data.message,
              tag: data.tag,
            };
            setToasts((prev) => [...prev, newToast]);
            setTimeout(() => {
              setToasts((prev) => prev.filter((t) => t.id !== newToast.id));
            }, 4000);
          }
        } catch {
          // Ignore parse errors
        }
      };

      ws.onclose = () => {
        wsRef.current = null;
        if (!unmounted) {
          reconnectTimeout = setTimeout(connect, 3000);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    }

    connect();

    return () => {
      unmounted = true;
      clearTimeout(reconnectTimeout);
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
  }, []);

  const selectSticker = useCallback((triggerId: string, stickerId: string) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: "PICKER_SELECT",
          triggerId,
          stickerId,
        })
      );
    }
    setActivePicker(null);
  }, []);

  const cancelPicker = useCallback((triggerId: string) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: "PICKER_CANCEL",
          triggerId,
        })
      );
    }
    setActivePicker(null);
  }, []);

  // Toasts raised by the panel itself, same look and timeout as server ones
  const notify = useCallback((status: ToastMessage["status"], message: string) => {
    const toast: ToastMessage = { id: `${Date.now()}-${Math.random()}`, status, message };
    setToasts((prev) => [...prev, toast]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== toast.id)), 4000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return {
    status,
    qrDataUrl,
    activePicker,
    toasts,
    refreshStatus,
    notify,
    selectSticker,
    cancelPicker,
    dismissToast,
  };
}
