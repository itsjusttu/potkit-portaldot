// When the floating transaction status box may be on screen. Portaldot Wallet has its own panel with the same steps, so the
// box stays away until something was actually sent (the person clicked Sign) and that panel has been closed.
export const txBoxVisible = (s: { shown: boolean; portaldot: boolean; sent: boolean; panelOpen: boolean }) =>
  s.shown && !s.panelOpen && (!s.portaldot || s.sent);
