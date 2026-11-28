import { useSyncExternalStore } from "react";

export type VoiceStatus = "checking" | "consent" | "deferred" | "downloading" | "ready" | "error" | "unavailable" | "locked";
type Channel = "model" | `stt:${string}` | `tts:${string}`;

export type VietNoteDownloadPhase = "idle" | "downloading" | "ready" | "error";

export type VietNoteDownloadProgress = {
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  phase: VietNoteDownloadPhase;
};

const empty: Partial<Record<Channel, VoiceStatus>> = {};
let snapshot = empty;
const listeners = new Set<() => void>();

const emptyProgress: VietNoteDownloadProgress = { loadedBytes: 0, totalBytes: 0, percent: 0, phase: "idle" };
let progressSnapshot: VietNoteDownloadProgress = emptyProgress;
const progressListeners = new Set<() => void>();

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

export function getVietNoteDownloadProgress() {
  return progressSnapshot;
}

export function setVietNoteDownloadProgress(next: VietNoteDownloadProgress) {
  if (
    progressSnapshot.loadedBytes === next.loadedBytes &&
    progressSnapshot.totalBytes === next.totalBytes &&
    progressSnapshot.percent === next.percent &&
    progressSnapshot.phase === next.phase
  ) {
    return;
  }
  progressSnapshot = next;
  for (const listener of progressListeners) listener();
}

export function dismissVietNoteDownloadProgress() {
  if (progressSnapshot.phase === "idle") return;
  progressSnapshot = { ...progressSnapshot, phase: "idle" };
  for (const listener of progressListeners) listener();
}

function subscribeProgress(listener: () => void) {
  progressListeners.add(listener);
  return () => { progressListeners.delete(listener); };
}

export function useVietNoteDownloadProgress() {
  return useSyncExternalStore(subscribeProgress, () => progressSnapshot, () => emptyProgress);
}
