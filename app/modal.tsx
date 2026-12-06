"use client";

import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

export function Modal({ title, children, onClose, className, closeDisabled }: {
  title: string; children: ReactNode; onClose: () => void; className?: string; closeDisabled?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className={className} aria-label={title} onCancel={event => {
    event.preventDefault();
    if (!closeDisabled) onClose();
  }}>
    <div className="dialog-heading">
      <h2>{title}</h2>
      <button className="icon-button" disabled={closeDisabled} aria-label="Fermer" onClick={onClose}><X size={20} /></button>
    </div>
    {children}
  </dialog>;
}
