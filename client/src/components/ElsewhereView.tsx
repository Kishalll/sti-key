import React from "react";
import { MessageCircle } from "lucide-react";
import { closePanel, goToWhatsApp } from "../hooks/useOnWhatsApp";

export const ElsewhereView: React.FC = () => (
  <div className="min-h-screen flex flex-col items-center justify-center px-8 text-center bg-bg text-fg font-sans rise">
    <MessageCircle className="w-10 h-10 text-accent-text" />
    <p className="mt-4 text-[16px] font-medium">Sti-Key works in WhatsApp Web</p>
    <p className="mt-1 text-[14px] text-muted">Switch to your WhatsApp tab to send and manage stickers.</p>
    <div className="mt-6 flex gap-2">
      <button
        type="button"
        onClick={() => goToWhatsApp()}
        className="h-10 px-5 rounded-full bg-accent text-accent-fg text-[14px] font-medium hover:brightness-110"
      >
        Go to WhatsApp
      </button>
      <button
        type="button"
        onClick={closePanel}
        className="h-10 px-5 rounded-full text-[14px] text-accent-text font-medium hover:bg-hover"
      >
        Close
      </button>
    </div>
  </div>
);
