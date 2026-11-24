import { request } from "./apiClient";

export interface VoiceOptionItem {
  id: string;
  name: string;
  provider: "edge" | "voxelle" | "vieneu" | "browser";
  language: string;
  gender: string;
  description: string;
  is_default: boolean;
  is_premium: boolean;
  is_locked: boolean;
  lock_reason?: string | null;
}

export interface STTEngineItem {
  id: string;
  name: string;
  provider: string;
  description: string;
  is_default: boolean;
  is_premium: boolean;
  is_locked: boolean;
  lock_reason?: string | null;
}

export interface VoiceOptionsResponse {
  is_premium_user: boolean;
  voices: VoiceOptionItem[];
  stt_engines: STTEngineItem[];
}

export const voiceApi = {
  getTtsStatus: (signal?: AbortSignal) => request<{
    voxelle: "ready" | "error" | "unavailable";
    vieneu: "configured" | "unavailable";
  }>("/api/v1/voice/tts/status", { method: "GET", signal, cache: "no-store" }),

  getVoiceOptions: async (language?: string, signal?: AbortSignal): Promise<VoiceOptionsResponse> => {
    const query = language ? `?language=${encodeURIComponent(language)}` : "";
    return request<VoiceOptionsResponse>(`/api/v1/voice/options${query}`, {
      method: "GET",
      signal,
      cache: "no-store",
    });
  },

  getVoicePreviewUrl: (voice: string, pitch?: string, text?: string): string => {
    const params = new URLSearchParams();
    if (voice) params.append("voice", voice);
    if (pitch) params.append("pitch", pitch);
    if (text) params.append("text", text);
    return `/api/v1/voice/preview?${params.toString()}`;
  },

  uploadUserTurnAudio: async (
    sessionId: number | string,
    turnId: number,
    audioBlob: Blob
  ): Promise<{ status: string; audio_url: string }> => {
    const formData = new FormData();
    const ext = audioBlob.type.includes("mp4")
      ? "mp4"
      : audioBlob.type.includes("ogg")
      ? "ogg"
      : audioBlob.type.includes("wav")
      ? "wav"
      : "webm";
    const filename = `turn_${turnId}_user.${ext}`;
    formData.append("file", audioBlob, filename);

    return request<{ status: string; audio_url: string }>(
      `/api/v1/interviews/sessions/${sessionId}/turns/${turnId}/user-audio`,
      {
        method: "POST",
        body: formData,
      }
    );
  },
};
