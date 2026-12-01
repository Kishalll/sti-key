import React from "react";
import { X } from "lucide-react";
import { ToastMessage } from "../types";
import { LOGO } from "../logo";

interface ToastContainerProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export const ToastContainer: React.FC<ToastContainerProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div className="fixed inset-x-3 bottom-3 z-50 flex flex-col gap-2 pointer-events-none" aria-live="polite">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role={toast.status === "error" ? "alert" : "status"}
          className="pointer-events-auto flex items-center gap-2 rounded-lg bg-inverse text-inverse-fg pl-4 pr-1.5 py-1.5 text-[14px] shadow-[0_4px_12px_rgba(var(--shadow),0.25)] rise"
        >
          {toast.status === "success" && <img src={LOGO} alt="" className="w-6 h-6 -ml-1" />}
          <span className="flex-1 py-1">{toast.message}</span>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            className="p-1.5 rounded-full opacity-70 hover:opacity-100"
            aria-label="Dismiss"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
