"use client";

import { useI18n } from "@/context/I18nContext";
import { setPreferredStt, useVoicePreferences } from "@/lib/speech/voicePreferences";
import { requestVietNoteConsent, VIETNOTE } from "@/lib/speech/vietnote";
import { useVoiceStatus } from "@/lib/speech/voiceStatus";

export function VietNoteChoice({ language, disabled }: { language: string; disabled?: boolean }) {
  const { locale } = useI18n();
  const { stt, previousStt } = useVoicePreferences();
  if (!/^vi(?:-|$)/i.test(language)) return null;
  return (
    <label className="inline-flex min-h-11 items-center gap-2 text-sm">
      <input type="checkbox" checked={stt === VIETNOTE} disabled={disabled}
        onChange={(event) => setPreferredStt(event.target.checked ? VIETNOTE : previousStt)} />
      {locale === "vi" ? "VietNote — Nhận diện trên thiết bị" : "VietNote — On-device recognition"}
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
    return <p role="status" className="my-2 text-sm">{vi ? "Đang chuẩn bị nhận diện giọng nói…" : "Preparing speech recognition…"}</p>;
  }
  return (
    <div className="my-2 space-y-2 text-sm">
      <p role="alert">{model === "deferred"
        ? (vi ? "VietNote chưa tải. Bạn có thể xác nhận tải lại hoặc tiếp tục bằng cách khác." : "VietNote hasn't been downloaded. You can download it or continue another way.")
        : (vi ? "VietNote chưa sẵn sàng. Kiểm tra kết nối, dung lượng hoặc quyền micro rồi thử lại." : "VietNote is unavailable. Check your connection, storage or microphone permission, then try again.")}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="min-h-11 rounded-md border px-3" onClick={() => {
          if (model === "deferred" || model === "error") requestVietNoteConsent();
          onRetry();
        }}>{vi ? "Thử lại" : "Retry"}</button>
        <button type="button" className="min-h-11 rounded-md border px-3" onClick={onType}>{vi ? "Gõ câu trả lời" : "Type your answer"}</button>
        <button type="button" className="min-h-11 rounded-md border px-3" onClick={() => {
          setPreferredStt(previousStt);
          onSwitch();
        }}>{vi ? "Chuyển sang STT hiện tại" : "Switch to previous STT"}</button>
      </div>
    </div>
  );
}
