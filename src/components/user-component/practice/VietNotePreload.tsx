"use client";

import { useEffect } from "react";
import { AlertCircle, CheckCircle2, Cpu, Download, Loader2, RotateCcw, X } from "lucide-react";
import { useI18n } from "@/context/I18nContext";
import {
  acceptVietNoteDownload,
  checkVietNoteModel,
  declineVietNoteDownload,
  VIETNOTE_MODEL_TOTAL_BYTES,
} from "@/lib/speech/vietnote";
import {
  dismissVietNoteDownloadProgress,
  useVietNoteDownloadProgress,
  useVoiceStatus,
} from "@/lib/speech/voiceStatus";

function formatMegabytes(bytes: number) {
  return (bytes / (1024 * 1024)).toFixed(1);
}

export function VietNotePreload() {
  const { locale } = useI18n();
  const status = useVoiceStatus().model;
  const progress = useVietNoteDownloadProgress();
  const vi = locale === "vi";

  useEffect(() => {
    const check = () => { if (!document.hidden) void checkVietNoteModel(true); };
    check();
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, []);

  const showProgressToast =
    status === "downloading" ||
    (progress.phase === "ready" && status === "ready") ||
    (progress.phase === "error" && status === "error");

  if (showProgressToast) {
    const isError = progress.phase === "error" && status === "error";
    const isDone = progress.phase === "ready" && status === "ready";
    const percent = isDone ? 100 : progress.percent;
    const resolvedTotalBytes = progress.totalBytes || VIETNOTE_MODEL_TOTAL_BYTES;
    const totalMb = formatMegabytes(resolvedTotalBytes);
    const loadedMb = formatMegabytes(isDone ? resolvedTotalBytes : progress.loadedBytes);

    return (
      <aside
        aria-live="polite"
        aria-label={vi ? "Tiến trình tải model Interviewly" : "Interviewly model download progress"}
        style={{
          position: "fixed",
          right: 20,
          bottom: 20,
          zIndex: 10050,
          width: 320,
          maxWidth: "calc(100vw - 32px)",
          borderRadius: 16,
          border: isError
            ? "1px solid rgba(185, 28, 28, 0.24)"
            : isDone
            ? "1px solid rgba(21, 128, 61, 0.24)"
            : "1px solid rgba(106, 72, 49, 0.16)",
          background: "#ffffff",
          boxShadow: "0 14px 36px rgba(33, 25, 20, 0.16)",
          padding: "13px 15px",
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0 }}>
            <div
              style={{
                width: 30,
                height: 30,
                borderRadius: 8,
                flexShrink: 0,
                background: isError
                  ? "rgba(220, 38, 38, 0.1)"
                  : isDone
                  ? "rgba(22, 163, 74, 0.12)"
                  : "linear-gradient(135deg, #d98236 0%, #8b4513 100%)",
                color: isError ? "#b91c1c" : isDone ? "#15803d" : "#ffffff",
                display: "grid",
                placeItems: "center",
              }}
            >
              {isError ? (
                <AlertCircle size={16} />
              ) : isDone ? (
                <CheckCircle2 size={16} />
              ) : (
                <Loader2 size={15} className="animate-spin" />
              )}
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#211914", lineHeight: 1.25 }}>
                {isError
                  ? (vi ? "Tải model Interviewly thất bại" : "Interviewly model download failed")
                  : isDone
                  ? (vi ? "Model Interviewly đã sẵn sàng" : "Interviewly model ready")
                  : (vi ? "Đang tải model Interviewly..." : "Downloading Interviewly model...")}
              </div>
              <div style={{ fontSize: 11.5, color: "rgba(45, 31, 23, 0.68)", marginTop: 2, fontVariantNumeric: "tabular-nums" }}>
                {isError
                  ? (vi ? "Kiểm tra kết nối rồi thử lại" : "Check your connection and retry")
                  : `${loadedMb} / ${totalMb} MB`}
              </div>
            </div>
          </div>

          {isError ? (
            <button
              type="button"
              aria-label={vi ? "Đóng" : "Close"}
              onClick={dismissVietNoteDownloadProgress}
              style={{
                width: 26,
                height: 26,
                borderRadius: "50%",
                border: "1px solid rgba(106, 72, 49, 0.14)",
                background: "#faf7f2",
                color: "#543a2a",
                display: "grid",
                placeItems: "center",
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              <X size={13} />
            </button>
          ) : (
            <span
              style={{
                fontSize: 13,
                fontWeight: 800,
                color: isDone ? "#15803d" : "#8b4513",
                fontVariantNumeric: "tabular-nums",
                flexShrink: 0,
              }}
            >
              {percent}%
            </span>
          )}
        </div>

        {!isError && (
          <div
            role="progressbar"
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            style={{
              width: "100%",
              height: 7,
              borderRadius: 999,
              background: "rgba(106, 72, 49, 0.12)",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${percent}%`,
                height: "100%",
                borderRadius: 999,
                background: isDone
                  ? "linear-gradient(90deg, #16a34a 0%, #15803d 100%)"
                  : "linear-gradient(90deg, #d98236 0%, #8b4513 100%)",
                transition: "width 140ms ease-out",
              }}
            />
          </div>
        )}

        {isError && (
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <button
              type="button"
              onClick={() => { void acceptVietNoteDownload().catch(() => {}); }}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "6px 12px",
                borderRadius: 8,
                border: "none",
                background: "linear-gradient(135deg, #211813 0%, #3a281e 100%)",
                color: "#fffaf4",
                fontSize: 12,
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              <RotateCcw size={12} />
              <span>{vi ? "Thử lại" : "Retry"}</span>
            </button>
          </div>
        )}
      </aside>
    );
  }

  if (status !== "consent") return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="vietnote-preload-title"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 10060,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        background: "rgba(33, 25, 20, 0.52)",
        backdropFilter: "blur(8px)",
        WebkitBackdropFilter: "blur(8px)",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) declineVietNoteDownload();
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 440,
          borderRadius: 20,
          border: "1px solid rgba(106, 72, 49, 0.14)",
          background: "#ffffff",
          boxShadow: "0 24px 60px rgba(33, 25, 20, 0.24)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "14px 20px",
            borderBottom: "1px solid rgba(106, 72, 49, 0.1)",
            background: "linear-gradient(135deg, #faf7f2 0%, #ffffff 100%)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 9,
                background: "linear-gradient(135deg, #d98236 0%, #8b4513 100%)",
                color: "#ffffff",
                display: "grid",
                placeItems: "center",
                boxShadow: "0 2px 8px rgba(217, 130, 54, 0.25)",
              }}
            >
              <Cpu size={17} />
            </div>
            <h2
              id="vietnote-preload-title"
              style={{ margin: 0, fontSize: 15, fontWeight: 750, color: "#211914" }}
            >
              {vi ? "Tải model nhận diện Interviewly?" : "Download the Interviewly speech model?"}
            </h2>
          </div>
          <button
            type="button"
            aria-label={vi ? "Đóng" : "Close"}
            onClick={declineVietNoteDownload}
            style={{
              width: 30,
              height: 30,
              borderRadius: "50%",
              border: "1px solid rgba(106, 72, 49, 0.14)",
              background: "#ffffff",
              color: "#211914",
              display: "grid",
              placeItems: "center",
              cursor: "pointer",
            }}
          >
            <X size={15} />
          </button>
        </div>

        <div style={{ padding: "16px 20px 20px", display: "flex", flexDirection: "column", gap: 16 }}>
          <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55, color: "rgba(45, 31, 23, 0.78)" }}>
            {vi
              ? "Tải khoảng 87 MB vào bộ nhớ trình duyệt để nhận diện tiếng Việt trực tiếp trên thiết bị (nhanh và ổn định trên mọi trình duyệt). Bạn có thể tải sau trong Cài đặt."
              : "Download about 87 MB to this browser for on-device Vietnamese speech recognition. You can download it later in Settings."}
          </p>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={declineVietNoteDownload}
              style={{
                minHeight: 40,
                padding: "8px 16px",
                borderRadius: 10,
                border: "1px solid rgba(106, 72, 49, 0.18)",
                background: "#faf7f2",
                color: "#543a2a",
                fontSize: 13,
                fontWeight: 650,
                cursor: "pointer",
              }}
            >
              {vi ? "Để sau" : "Not now"}
            </button>
            <button
              type="button"
              onClick={() => { void acceptVietNoteDownload().catch(() => {}); }}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 7,
                minHeight: 40,
                padding: "8px 18px",
                borderRadius: 10,
                border: "none",
                background: "linear-gradient(135deg, #211813 0%, #3a281e 100%)",
                color: "#fffaf4",
                fontSize: 13,
                fontWeight: 700,
                cursor: "pointer",
                boxShadow: "0 4px 12px rgba(33, 24, 19, 0.18)",
              }}
            >
              <Download size={14} />
              <span>{vi ? "Đồng ý tải model" : "Download model"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
