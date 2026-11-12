import { createPortal } from "react-dom";

export type ToastKind = "success" | "error" | "info" | "warning";

type GedFlowToastProps = {
  kind: ToastKind;
  message: string;
};

export function GedFlowToast({ kind, message }: GedFlowToastProps) {
  const icon = kind === "success" ? "\u2713" : kind === "error" ? "!" : kind === "warning" ? "\u26a0" : "i";
  return createPortal(
    <div className={`gedflow-toast gedflow-toast-${kind}`} role={kind === "error" ? "alert" : "status"} aria-live="polite">
      <span className="gedflow-toast-icon" aria-hidden="true">{icon}</span>
      {message}
    </div>,
    document.body,
  );
}
