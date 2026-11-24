"use client";

import { useEffect } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
  return (
    <Dialog open={status === "consent"} onOpenChange={(open) => { if (!open) declineVietNoteDownload(); }}>
      <DialogContent className="z-[10000]">
        <DialogHeader>
          <DialogTitle>{vi ? "Tải model nhận diện VietNote?" : "Download the VietNote speech model?"}</DialogTitle>
          <DialogDescription>
            {vi
              ? "Tải khoảng 87 MB vào trình duyệt này để nhận diện tiếng Việt trên thiết bị. Bạn có thể tải sau trong Cài đặt."
              : "Download about 87 MB to this browser for on-device Vietnamese speech recognition. You can download it later in Settings."}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <button type="button" className="min-h-11 rounded-md border px-4" onClick={declineVietNoteDownload}>
            {vi ? "Để sau" : "Not now"}
          </button>
          <button type="button" className="min-h-11 rounded-md bg-primary px-4 font-medium text-primary-foreground"
            onClick={() => { void acceptVietNoteDownload().catch(() => {}); }}>
            {vi ? "Đồng ý tải model" : "Download model"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
