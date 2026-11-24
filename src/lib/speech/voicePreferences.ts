"use client";

import { useSyncExternalStore } from "react";
import { VIETNOTE } from "./vietnote";

export type TtsEngine = "browser" | "edge" | "voxelle" | "vieneu";
type PreviousStt = "browser_speech" | "whisper_pro";
export type SttEngine = PreviousStt | typeof VIETNOTE;
export type VoiceGender = "male" | "female";
type TtsPreference = { engine?: TtsEngine; voice?: string; browserVoice?: string; browserVoiceGender?: VoiceGender };
type VoicePreferences = { stt: SttEngine; previousStt: PreviousStt; tts: Record<string, TtsPreference>; sttSelected?: boolean };

const key = "interviewly_voice_preferences_v1";
const eventName = "interviewly:voice-preferences";
const defaults: VoicePreferences = { stt: VIETNOTE, previousStt: "browser_speech", tts: {} };
let snapshot = defaults;
let previousRaw: string | null | undefined;

function isTtsEngine(value: string | null): value is TtsEngine {
  return value === "browser" || value === "edge" || value === "voxelle" || value === "vieneu";
}

export function isSttEngine(value: string): value is SttEngine {
  return value === "browser_speech" || value === "whisper_pro" || value === VIETNOTE;
}

export function getVoicePreferences() {
  if (typeof window === "undefined") return defaults;
  try {
    const raw = localStorage.getItem(key);
    if (raw === previousRaw) return snapshot;
    previousRaw = raw;
    if (raw) {
      const saved = JSON.parse(raw) as Partial<VoicePreferences>;
      const previousStt = saved.previousStt === "browser_speech" ? saved.previousStt : defaults.previousStt;
      const sttSelected = saved.sttSelected === true || saved.stt === "browser_speech";
      const stt = sttSelected && saved.stt && isSttEngine(saved.stt) ? saved.stt : VIETNOTE;
      snapshot = { stt, previousStt, tts: saved.tts ?? {}, sttSelected };
      return snapshot;
    }
    const legacyStt = localStorage.getItem("preferred_stt_engine");
    const previousStt = defaults.previousStt;
    const globalEngine = localStorage.getItem("preferred_tts_engine");
    const globalVoice = localStorage.getItem("interviewly_preferred_voice");
    const globalBrowserVoice = localStorage.getItem("preferred_browser_voice");
    const tts: VoicePreferences["tts"] = {};
    for (const lang of ["vi", "en", "zh", "ja", "ko", "fr", "de", "es"]) {
      const engine = localStorage.getItem(`interviewly_preferred_tts_engine_${lang}`);
      const voice = localStorage.getItem(`interviewly_preferred_voice_${lang}`);
      const browserVoice = localStorage.getItem(`interviewly_preferred_browser_voice_${lang}`);
      tts[lang] = {
        engine: isTtsEngine(engine) ? engine : lang === "vi" && isTtsEngine(globalEngine) ? globalEngine : undefined,
        voice: voice || (globalVoice?.toLowerCase().startsWith(`${lang}-`) ? globalVoice : undefined),
        browserVoice: browserVoice || (lang === "vi" ? globalBrowserVoice ?? undefined : undefined),
      };
    }
    const sttSelected = legacyStt === "browser_speech";
    snapshot = { stt: sttSelected ? "browser_speech" : VIETNOTE, previousStt, tts, sttSelected };
  } catch {
    // Keep the in-memory preference if storage is unavailable.
  }
  return snapshot;
}

function subscribe(listener: () => void) {
  const receive = (event: StorageEvent) => { if (event.key === key || event.key === null) listener(); };
  window.addEventListener("storage", receive);
  window.addEventListener(eventName, listener);
  return () => {
    window.removeEventListener("storage", receive);
    window.removeEventListener(eventName, listener);
  };
}

export function useVoicePreferences() {
  return useSyncExternalStore(subscribe, getVoicePreferences, () => defaults);
}

function save(next: VoicePreferences) {
  snapshot = next;
  try {
    const raw = JSON.stringify(next);
    localStorage.setItem(key, raw);
    previousRaw = raw;
  } catch {
    // The current tab can still use the preference.
  }
  window.dispatchEvent(new Event(eventName));
}

export function setPreferredStt(stt: SttEngine) {
  const current = getVoicePreferences();
  if (current.stt !== stt || !current.sttSelected) {
    save({ ...current, stt, previousStt: stt === VIETNOTE ? current.previousStt : stt, sttSelected: true });
  }
}

export function setPreferredTts(language: string, update: TtsPreference) {
  const current = getVoicePreferences();
  save({ ...current, tts: { ...current.tts, [language]: { ...current.tts[language], ...update } } });
}

export function usesVietNote(language: string, stt = getVoicePreferences().stt) {
  return stt === VIETNOTE && /^vi(?:-|$)/i.test(language);
}
