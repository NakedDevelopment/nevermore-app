import { create } from 'zustand';

// `code` is an invite code the user confirmed on RedeemInviteCode before they
// had an account. Redeemed automatically right after the following sign-up or
// sign-in completes, then cleared — see authStore.
//
// `incomingToken` is a /invite?token= deep link the invitee has not confirmed.
// It survives sign-up/sign-in so they land back on Enter Invitation Code, and
// it is not auto-redeemed.
export type PendingCodeKind = 'invitation' | 'access_code';

interface PendingInviteState {
  code: string | null;
  /** Set when Enter Invitation Code classified the typed code. Access codes stay off the invitation registration path. */
  codeKind: PendingCodeKind | null;
  incomingToken: string | null;
  setCode: (code: string, kind?: PendingCodeKind) => void;
  setIncomingToken: (token: string) => void;
  clearIncomingToken: () => void;
  clear: () => void;
}

export const usePendingInviteStore = create<PendingInviteState>((set) => ({
  code: null,
  codeKind: null,
  incomingToken: null,
  setCode: (code, kind) => set({ code, codeKind: kind ?? null }),
  setIncomingToken: (token) => set({ incomingToken: token }),
  clearIncomingToken: () => set({ incomingToken: null }),
  clear: () => set({ code: null, codeKind: null }),
}));
