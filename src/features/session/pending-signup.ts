import { ApiError } from '@/features/api/types';

/**
 * The code flow in progress (sign in or create an account), shared between the email/details
 * screen and the code screen. Held in memory only, never in route params (on the web those end
 * up in the address bar and history) and never on disk. Gone when the app restarts.
 *
 * `ticket` is the proof that this device asked for the code; the server needs it with the code.
 */
export type CodeFlow = {
  mode: 'signin' | 'signup';
  ticket: string;
  /** Masked address the code went to ("mi****@gmail.com"). */
  sentTo: string;
  /** What the person typed, so "Change email" can put it back. */
  email: string;
  resendIn: number;
  /** Test servers only. */
  devCode?: string;
};

let flow: CodeFlow | null = null;
export const codeFlow = {
  set: (f: CodeFlow) => {
    flow = f;
  },
  get: () => flow,
  update: (patch: Partial<CodeFlow>) => {
    if (flow) flow = { ...flow, ...patch };
  },
  clear: () => {
    flow = null;
  },
};

/** Human message for any thrown value. */
export const errorMessage = (e: unknown) =>
  e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Please try again.';
