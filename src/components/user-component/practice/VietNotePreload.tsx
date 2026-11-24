"use client";

import { useEffect } from "react";
import { Cpu, Download, X } from "lucide-react";
import { useI18n } from "@/context/I18nContext";
import { acceptVietNoteDownload, checkVietNoteModel, declineVietNoteDownload } from "@/lib/speech/vietnote";
import { useVoiceStatus } from "@/lib/speech/voiceStatus";

export function VietNotePreload() {
  const { locale } = useI18n();
  const status = useVoiceStatus().model;
  const vi = locale === "vi";

  useEffect(() => {
    const check = () => { if (!document.hidden) void checkVietNoteModel(true); };
    check();
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, []);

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
              {vi ? "Tải model nhận diện VietNote?" : "Download the VietNote speech model?"}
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
