/**
 * The admin page's link to the brain (brief 0034, was the Console of M8). Actions on the home are ordinary commands (POST
 * /api/command), so they meet the same router, Confirm and checks as one typed on the VEGAS screen.
 */
import { useToast } from '@astryxdesign/core/Toast';
import { errorText, post } from '../api';

export * from '../api';

/** Sends a command as the owner and shows VEGAS's answer; reloads twice, since a relay's new state can land after the answer. */
export function useCommand(reload: () => void): (text: string) => Promise<void> {
  const toast = useToast();
  return async (text) => {
    try {
      const r = await post<{ answer: string }>('/api/command', { text });
      toast({ body: r.answer || 'Xong.' });
    } catch (e) {
      toast({ body: errorText(e), type: 'error' });
    }
    reload();
    setTimeout(reload, 1500);
  };
}

/** Calls an admin route, shows `done(result)` or the error, then reloads. */
export function useAction(reload: () => void): <T>(path: string, body: object, done: (r: T) => string) => Promise<void> {
  const toast = useToast();
  return async (path, body, done) => {
    try {
      toast({ body: done(await post(path, body)) });
    } catch (e) {
      toast({ body: errorText(e), type: 'error' });
    }
    reload();
  };
}
