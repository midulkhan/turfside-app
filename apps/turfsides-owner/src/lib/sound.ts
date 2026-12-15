import { createAudioPlayer, type AudioPlayer } from 'expo-audio';

/**
 * The short chime when a scanned ticket is found. One player, made on first use and reused, so the
 * sound starts at once. It follows the phone's silent switch (the haptic still plays when muted).
 */
let player: AudioPlayer | null = null;

export function playTicketFound() {
  try {
    if (!player) player = createAudioPlayer(require('@/assets/sounds/ticket-found.m4a'));
    void player.seekTo(0).then(() => player?.play()).catch(() => {});
  } catch {
    // No sound is never a reason to stop the gate.
  }
}
