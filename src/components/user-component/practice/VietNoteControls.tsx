"use client";

import { AlertCircle, ArrowRightLeft, Cpu, Keyboard, Loader2, RotateCcw, Trash2 } from "lucide-react";
import { useI18n } from "@/context/I18nContext";
import { setPreferredStt, useVoicePreferences } from "@/lib/speech/voicePreferences";
import { requestVietNoteConsent, resetAndRedownloadVietNoteModel, VIETNOTE } from "@/lib/speech/vietnote";
import { useVoiceStatus } from "@/lib/speech/voiceStatus";
import styles from "./VietNoteControls.module.css";

export function VietNoteChoice({ language, disabled }: { language: string; disabled?: boolean }) {
  const { locale } = useI18n();
  const { stt, previousStt } = useVoicePreferences();
  if (!/^vi(?:-|$)/i.test(language)) return null;
  const checked = stt === VIETNOTE;
  return (
    <label
      className={`${styles.choiceCard} ${checked ? styles.choiceActive : ""} ${disabled ? styles.choiceDisabled : ""}`}
    >
      <span className={styles.choiceLeft}>
        <input
          type="checkbox"
          className={styles.choiceCheckbox}
          checked={checked}
          disabled={disabled}
          onChange={(event) => setPreferredStt(event.target.checked ? VIETNOTE : previousStt)}
        />
        <span>{locale === "vi" ? "Interviewly — Nhận diện trên thiết bị" : "Interviewly — On-device recognition"}</span>
      </span>
      <span className={styles.choiceBadge}>
        <Cpu size={11} />
        {locale === "vi" ? "Local AI" : "On-device"}
      </span>
    </label>
  );
}

export function VietNoteStatus({ state, onRetry, onType, onSwitch }: {
  state: "idle" | "loading" | "error";
  onRetry: () => void;
  onType: () => void;
  onSwitch: () => void;
}) {
  const { locale } = useI18n();
  const { previousStt } = useVoicePreferences();
  const model = useVoiceStatus().model;
  const vi = locale === "vi";
  if (state === "idle") return null;
  if (state === "loading") {
    return (
      <div role="status" className={styles.statusLoading}>
        <Loader2 size={16} className={styles.statusSpinner} />
        <span>{vi ? "Đang chuẩn bị nhận diện giọng nói Interviewly…" : "Preparing Interviewly speech recognition…"}</span>
      </div>
    );
  }

  const isDeferred = model === "deferred";
  return (
    <div className={`${styles.statusAlert} ${isDeferred ? styles.statusAlertDeferred : ""}`}>
      <div className={styles.statusHeader}>
        <div className={styles.statusIconWrap}>
          <AlertCircle size={16} />
        </div>
        <div className={styles.statusCopy}>
          <span className={styles.statusTitle}>
            {isDeferred
              ? (vi ? "Chưa tải model Interviewly" : "Interviewly model not downloaded")
              : (vi ? "Model Interviewly chưa sẵn sàng" : "Interviewly model is unavailable")}
          </span>
          <p role="alert" className={styles.statusMessage}>
            {isDeferred
              ? (vi
                ? "Bạn có thể xác nhận tải lại model hoặc chọn cách trả lời khác bên dưới."
                : "You can download the model or continue another way below.")
              : (vi
                ? "Kiểm tra kết nối, dung lượng bộ nhớ trình duyệt hoặc quyền micro rồi thử lại."
                : "Check your connection, browser storage or microphone permission, then try again.")}
          </p>
        </div>
      </div>
      <div className={styles.statusActions}>
        <button
          type="button"
          className={styles.btnPrimaryWarm}
          onClick={() => {
            if (model === "deferred" || model === "error") requestVietNoteConsent();
            onRetry();
          }}
        >
          <RotateCcw size={13} />
          <span>{vi ? "Thử lại" : "Retry"}</span>
        </button>
        {!isDeferred && (
          <button
            type="button"
            className={styles.btnSecondaryCrisp}
            onClick={() => {
              void resetAndRedownloadVietNoteModel()
                .then(() => { onRetry(); })
                .catch(() => {});
            }}
          >
            <Trash2 size={13} />
            <span>{vi ? "Xóa cache & tải lại" : "Clear cache & redownload"}</span>
          </button>
        )}
        <button
          type="button"
          className={styles.btnSecondaryCrisp}
          onClick={() => {
            setPreferredStt(previousStt);
            onSwitch();
          }}
        >
          <ArrowRightLeft size={13} />
          <span>{vi ? "Chuyển sang Web Speech" : "Switch to Web Speech"}</span>
        </button>
        <button type="button" className={styles.btnSubtleWarm} onClick={onType}>
          <Keyboard size={13} />
          <span>{vi ? "Gõ câu trả lời" : "Type your answer"}</span>
        </button>
      </div>
    </div>
  );
}
