/**
 * Lets any part of the app make the pangolin companion react (components/mascot/companion.tsx):
 * cheer after a save, droop after an error. Browser only; does nothing on the server.
 */
export type MascotReaction = { mood: 'happy' | 'excited' | 'sad'; say?: string };

export const MASCOT_EVENT = 'vinnora:mascot';

export function mascotReact(reaction: MascotReaction) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<MascotReaction>(MASCOT_EVENT, { detail: reaction }));
}
