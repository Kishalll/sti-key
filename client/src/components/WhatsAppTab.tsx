import React, { useEffect, useState } from "react";
import { CheckCircle2, RefreshCw } from "lucide-react";
import { WhatsAppStatus } from "../types";
import { SERVER } from "../config";

interface WhatsAppTabProps {
  status: WhatsAppStatus;
  qrDataUrl: string | null;
  onRefresh: () => void;
}

export const WhatsAppTab: React.FC<WhatsAppTabProps> = ({ status, qrDataUrl, onRefresh }) => {
  const [loading, setLoading] = useState(false);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Poll while linking in case the live socket is down, the QR shows up a moment after Connect
  useEffect(() => {
    if (status === "connected") return;
    const timer = setInterval(onRefresh, 2000);
    return () => clearInterval(timer);
  }, [status, onRefresh]);

  const post = async (path: string) => {
    setLoading(true);
    setError(null);
    try {
      await fetch(`${SERVER}/api/whatsapp/${path}`, { method: "POST" });
    } catch {
      setError("Can't reach the Sti-Key server on port 3001.");
    } finally {
      setLoading(false);
      setConfirmUnlink(false);
      onRefresh();
    }
  };

  if (status === "connected") {
    return (
      <div className="p-4 rise">
        <div className="flex items-center gap-3">
          <CheckCircle2 className="w-6 h-6 text-accent-text flex-shrink-0" />
          <div>
            <p className="text-[16px] font-medium">Linked to your WhatsApp</p>
            <p className="text-[13px] text-muted">Sti-Key is listening as a linked device.</p>
          </div>
        </div>

        <dl className="mt-6 space-y-4 text-[13px]">
          <div>
            <dt className="font-medium">Send a sticker</dt>
            <dd className="mt-0.5 text-muted">
              In any chat, type a backslash and a sticker's tag, like <code className="text-fg">\hello</code>, then
              pick from the strip above the message box. Or click a sticker in this panel.
            </dd>
          </div>
          <div>
            <dt className="font-medium">Save one someone sent</dt>
            <dd className="mt-0.5 text-muted">
              Reply to it with <code className="text-fg">\save</code> or{" "}
              <code className="text-fg">\save my_tag</code>.
            </dd>
          </div>
        </dl>

        <div className="mt-8 pt-4 border-t border-line">
          <button
            type="button"
            onClick={() => (confirmUnlink ? post("logout") : setConfirmUnlink(true))}
            onBlur={() => setConfirmUnlink(false)}
            disabled={loading}
            className={`h-9 px-4 -ml-4 rounded-full text-[13px] font-medium ${
              confirmUnlink ? "bg-danger text-white" : "text-danger hover:bg-panel"
            }`}
          >
            {confirmUnlink ? "Tap again to unlink" : "Unlink device"}
          </button>
        </div>
        {error && <p className="mt-3 text-[13px] text-danger">{error}</p>}
      </div>
    );
  }

  if (status === "qr_ready" && qrDataUrl) {
    return (
      <div className="p-4 rise">
        <p className="text-[16px] font-medium">Link with your phone</p>
        <ol className="mt-2 space-y-1 text-[13px] text-muted list-decimal pl-4">
          <li>Open WhatsApp on your phone</li>
          <li>
            Go to <span className="text-fg">Settings</span>, then <span className="text-fg">Linked devices</span>
          </li>
          <li>
            Tap <span className="text-fg">Link a device</span> and scan this code
          </li>
        </ol>
        <div className="mt-5 mx-auto w-fit rounded-xl bg-white p-3">
          <img src={qrDataUrl} alt="WhatsApp link QR code" className="w-56 h-56" />
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 rise">
      <p className="text-[16px] font-medium">Not linked</p>
      <p className="mt-1 text-[13px] text-muted">
        Connect to get a QR code, then scan it from WhatsApp on your phone.
      </p>
      <button
        type="button"
        onClick={() => post("connect")}
        disabled={loading}
        className="mt-5 h-10 px-5 rounded-full bg-accent text-accent-fg text-[14px] font-medium inline-flex items-center gap-2 hover:brightness-110 disabled:opacity-60"
      >
        <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
        Connect
      </button>
      {error && <p className="mt-3 text-[13px] text-danger">{error}</p>}
    </div>
  );
};
