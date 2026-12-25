import { useEffect, useRef, useState } from 'react';
import { useEnrol } from './bridge';
import type { Desk } from './bridge';

/** Recording the owner's voice, over any screen: it starts by voice or from Cài đặt. VEGAS says every word here aloud too. */
export function OwnerVoice({ desk }: { desk: Desk | null }) {
  const step = useEnrol(desk);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDialogElement>(null);
  const on = !!step?.on;
  const stopped = !on && !step?.say; // nothing to tell: it goes away by itself
  useEffect(() => {
    if (on) setOpen(true);
    else if (stopped) setOpen(false);
  }, [on, stopped]);
  useEffect(() => {
    if (!open) return;
    const back = document.activeElement as HTMLElement | null;
    box.current!.showModal();
    return () => back?.focus(); // React takes the dialog away without closing it, so the browser would not
  }, [open]);
  if (!open || !step) return null;
  const failed = !on && !step.ok;
  const close = () => (on ? void desk!.stop() : setOpen(false));
  return (
    <dialog
      ref={box}
      className="confirm enrol"
      aria-labelledby="enrol"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <h2 id="enrol">Thu giọng của sếp</h2>
      {step.read && (
        <>
          <p className="read">{step.read}</p>
          <p className="dim num">
            Câu {step.n} trong {step.of}
          </p>
        </>
      )}
      <p role="status">{step.say}</p>
      <div className="answers">
        {failed && (
          <button type="button" className="primary" onClick={() => desk!.enrol!()}>
            Thu lại
          </button>
        )}
        <button type="button" className={failed ? undefined : 'primary'} onClick={close}>
          {on ? 'Dừng' : step.ok ? 'Xong' : 'Đóng'}
        </button>
      </div>
    </dialog>
  );
}
