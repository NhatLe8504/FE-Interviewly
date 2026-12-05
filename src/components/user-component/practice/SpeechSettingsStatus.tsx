"use client";

import { useEffect, useState } from "react";
import { Activity, Download, RotateCcw, Trash2 } from "lucide-react";
import { useI18n } from "@/context/I18nContext";
import { voiceApi } from "@/services/voiceApi";
import { getVoiceStatus, useVietNoteDownloadProgress, useVoiceStatus, type VoiceStatus } from "@/lib/speech/voiceStatus";
import { checkVietNoteModel, prepareVietNote, requestVietNoteConsent, resetAndRedownloadVietNoteModel, VIETNOTE } from "@/lib/speech/vietnote";
import { useVoicePreferences } from "@/lib/speech/voicePreferences";
import styles from "./VietNoteControls.module.css";

function getBadgeClass(value: VoiceStatus | "configured" | "unchecked" | undefined) {
  if (value === "ready" || value === "configured") return styles.badgeReady;
  if (value === "checking" || value === "downloading" || value === "consent" || value === "deferred") return styles.badgeWarn;
  if (value === "error") return styles.badgeError;
  return styles.badgeMuted;
}

export function SpeechSettingsStatus({ language = "vi" }: { language?: string }) {
  const { locale } = useI18n();
  const vi = locale === "vi";
  const status = useVoiceStatus();
  const downloadProgress = useVietNoteDownloadProgress();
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
    downloading: vi ? `Đang tải model (${downloadProgress.percent}%)` : `Downloading (${downloadProgress.percent}%)`,
    ready: vi ? "Sẵn sàng" : "Ready",
    error: vi ? "Lỗi · thử lại hoặc đổi bộ khác" : "Error · retry or switch",
    unavailable: vi ? "Không khả dụng" : "Unavailable",
    locked: vi ? "Yêu cầu Pro" : "Requires Pro",
    configured: vi ? "Khả dụng" : "Available",
    unchecked: vi ? "Chưa kiểm tra" : "Not checked yet",
  };

  const rows = [
    ["Model Interviewly", status.model],
    [`STT · Interviewly${selected === VIETNOTE ? (vi ? " (đang chọn)" : " (selected)") : ""}`, status[`stt:${VIETNOTE}`] ?? (status.model === "ready" ? "unchecked" : status.model)],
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
    <div className={styles.speechCard}>
      <div className={styles.speechCardHeader}>
        <h3 className={styles.speechCardTitle}>
          <Activity size={14} style={{ color: "#d98236" }} />
          <span>{vi ? "Trạng thái giọng nói & thiết bị" : "Speech & device status"}</span>
        </h3>
      </div>
      <dl className={styles.speechList} aria-live="polite">
        {rows.map(([label, value]) => (
          <div className={styles.speechRow} key={label}>
            <dt className={styles.speechTerm}>{label}</dt>
            <dd className={`${styles.speechValue} ${getBadgeClass(value)}`}>
              {labels[value ?? "unchecked"]}
            </dd>
          </div>
        ))}
      </dl>
      <div className={styles.speechActions}>
        {status.model !== "ready" && status.model !== "unavailable" && status.model !== "downloading" && (
          <button type="button" className={styles.btnPrimaryWarm} onClick={requestVietNoteConsent}>
            <Download size={13} />
            <span>{vi ? "Tải model Interviewly" : "Download Interviewly model"}</span>
          </button>
        )}
        {(status.model === "ready" || status.model === "error") && (
          <button
            type="button"
            className={styles.btnSecondaryCrisp}
            onClick={() => {
              void resetAndRedownloadVietNoteModel()
                .then(() => { setProbe((value) => value + 1); })
                .catch(() => {});
            }}
          >
            <Trash2 size={13} />
            <span>{vi ? "Xóa cache & tải lại" : "Clear cache & redownload"}</span>
          </button>
        )}
        <button type="button" className={styles.btnSecondaryCrisp} onClick={retry}>
          <RotateCcw size={13} />
          <span>{vi ? "Kiểm tra lại" : "Check again"}</span>
        </button>
      </div>
    </div>
  );
}
