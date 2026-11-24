import { useSyncExternalStore } from "react";

export type VoiceStatus = "checking" | "consent" | "deferred" | "downloading" | "ready" | "error" | "unavailable" | "locked";
type Channel = "model" | `stt:${string}` | `tts:${string}`;

const empty: Partial<Record<Channel, VoiceStatus>> = {};
let snapshot = empty;
const listeners = new Set<() => void>();

export function getVoiceStatus(channel: Channel) {
  return snapshot[channel];
}

export function setVoiceStatus(channel: Channel, status: VoiceStatus) {
  if (snapshot[channel] === status) return;
  snapshot = { ...snapshot, [channel]: status };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useVoiceStatus() {
  return useSyncExternalStore(subscribe, () => snapshot, () => empty);
}
