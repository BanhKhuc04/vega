import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

/** The app's one box for a yes or no (what the brain asks, and what Cài đặt asks before it deletes). Huỷ comes first and has the focus; Esc is Huỷ too. */
export function Question({ role, title, action, answer, children }: { role?: 'alertdialog'; title: string; action: string; answer: (yes: boolean) => void; children: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    box.current!.showModal();
    return () => back?.focus(); // React takes the box away without closing it, so the browser would not
  }, []);
  return (
    <dialog
      ref={box}
      role={role}
      className="confirm"
      aria-labelledby="ask ask-title"
      onCancel={(e) => {
        e.preventDefault();
        answer(false);
      }}
    >
      <h2 id="ask">Em cần sếp xác nhận</h2>
      <p id="ask-title">{title}</p>
      {children}
      <div className="answers">
        <button type="button" className="primary" onClick={() => answer(false)}>
          Huỷ
        </button>
        <button type="button" onClick={() => answer(true)}>
          {action}
        </button>
      </div>
    </dialog>
  );
}
