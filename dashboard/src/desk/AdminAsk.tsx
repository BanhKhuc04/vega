/**
 * The brain's question while the PC app's window shows Cài đặt (admin.html): the app's page is not there to ask it. In the
 * admin page's own dialog, as its styles differ; Huỷ comes first and has the focus, as in the app.
 */
import { useEffect } from 'react';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import type { Desk } from './bridge';
import { capital } from './text';
import { useNow, useVegas } from './vegas';

export default function AdminAsk({ desk }: { desk: Desk }) {
  const { ask, answer } = useVegas();
  const now = useNow(ask?.until);
  const waiting = !!ask;
  useEffect(() => {
    if (waiting) desk.notify();
  }, [waiting, desk]);
  if (!ask) return null;
  const verb = capital(ask.text);
  return (
    <AlertDialog
      isOpen
      onOpenChange={(open) => !open && answer(false)}
      title={`Em cần sếp xác nhận: ${ask.text}?`}
      description={`Tự huỷ sau ${Math.max(0, Math.ceil((ask.until - now) / 1000))} giây.`}
      cancelLabel="Huỷ"
      actionLabel={verb.length <= 24 ? verb : 'Đồng ý'}
      onAction={() => answer(true)}
    />
  );
}
