"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/context/I18nContext";
import { voiceApi } from "@/services/voiceApi";
import { getVoiceStatus, useVoiceStatus, type VoiceStatus } from "@/lib/speech/voiceStatus";
import { checkVietNoteModel, prepareVietNote, requestVietNoteConsent, VIETNOTE } from "@/lib/speech/vietnote";
import { useVoicePreferences } from "@/lib/speech/voicePreferences";

export function SpeechSettingsStatus({ language = "vi" }: { language?: string }) {
  const { locale } = useI18n();
  const vi = locale === "vi";
  const status = useVoiceStatus();
  const { stt, previousStt } = useVoicePreferences();
  const [probe, setProbe] = useState(0);
  const [cloud, setCloud] = useState<{ voxelle?: VoiceStatus; vieneu?: VoiceStatus | "configured" }>({});
  const [browserStt, setBrowserStt] = useState<VoiceStatus | "configured">("checking");
  const [browserTts, setBrowserTts] = useState<VoiceStatus | "configured">("checking");

  useEffect(() => {
    const controller = new AbortController();
    setCloud({ voxelle: "checking", vieneu: "checking" });
    void checkVietNoteModel();
    const browser = window as Window & { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
    setBrowserStt((browser.SpeechRecognition || browser.webkitSpeechRecognition) && typeof navigator.mediaDevices?.getUserMedia === "function"
      ? "configured" : "unavailable");
    setBrowserTts("speechSynthesis" in window ? "configured" : "unavailable");
    void voiceApi.getTtsStatus(AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]))
      .then((result) => { if (!controller.signal.aborted) setCloud(result); })
      .catch(() => { if (!controller.signal.aborted) setCloud({ voxelle: "error", vieneu: "error" }); });
    return () => controller.abort();
  }, [probe]);

  const selected = stt === VIETNOTE && !/^vi(?:-|$)/i.test(language) ? previousStt : stt;
  const labels: Record<VoiceStatus | "configured" | "unchecked", string> = {
    checking: vi ? "Đang kiểm tra…" : "Checking…",
    consent: vi ? "Chờ xác nhận tải" : "Waiting for approval",
    deferred: vi ? "Chưa tải · đã chọn để sau" : "Download deferred",
    downloading: vi ? "Đang tải model…" : "Downloading model…",
    ready: vi ? "Sẵn sàng" : "Ready",
    error: vi ? "Lỗi · thử lại hoặc chọn bộ khác" : "Error · retry or switch",
    unavailable: vi ? "Không khả dụng" : "Unavailable",
    locked: vi ? "Yêu cầu Pro" : "Requires Pro",
    configured: vi ? "Khả dụng · chưa thử trên thiết bị này" : "Available · not yet tested here",
    unchecked: vi ? "Chưa kiểm tra" : "Not checked yet",
  };

  const rows = [
    ["Model VietNote", status.model],
    [`STT · VietNote${selected === VIETNOTE ? (vi ? " (đang chọn)" : " (selected)") : ""}`, status[`stt:${VIETNOTE}`] ?? (status.model === "ready" ? "unchecked" : status.model)],
    ["STT · Web Speech", status["stt:browser_speech"] ?? browserStt],
    ...(selected === "whisper_pro" ? [["STT · Whisper", "unavailable"] as const] : []),
    ["TTS · Voxelle", status["tts:voxelle"] === "error" ? "error" : cloud.voxelle],
    ["TTS · VieNeu", status["tts:vieneu"] ?? cloud.vieneu],
    ["TTS · Edge", status["tts:edge"]],
    ["TTS · Web Speech", status["tts:browser"] ?? browserTts],
  ] as const;

  const retry = () => {
    setProbe((value) => value + 1);
    if (getVoiceStatus("model") === "ready" && getVoiceStatus("stt:vietnote_local") === "error") {
      void prepareVietNote().catch(() => {});
    }
  };

  return (
    <div className="my-3 w-full rounded-lg border p-3 text-sm">
      <h3 className="mb-2 font-semibold">{vi ? "Trạng thái giọng nói" : "Speech status"}</h3>
      <dl className="space-y-1" aria-live="polite">
        {rows.map(([label, value]) => (
          <div className="flex flex-wrap justify-between gap-x-3" key={label}>
            <dt>{label}</dt>
            <dd className={value === "error" ? "font-medium text-red-600 dark:text-red-400" : "text-muted-foreground"}>
              {labels[value ?? "unchecked"]}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-2 flex flex-wrap gap-2">
        {status.model !== "ready" && status.model !== "unavailable" && status.model !== "downloading" && (
          <button type="button" className="min-h-11 rounded-md border px-3" onClick={requestVietNoteConsent}>
            {vi ? "Tải model VietNote" : "Download VietNote model"}
          </button>
        )}
        <button type="button" className="min-h-11 rounded-md border px-3" onClick={retry}>
          {vi ? "Kiểm tra lại" : "Check again"}
        </button>
      </div>
    </div>
  );
}
