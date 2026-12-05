"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { prepareVietNote } from "@/lib/speech/vietnote";
import { usesVietNote, useVoicePreferences } from "@/lib/speech/voicePreferences";

export function useVietNotePreparation() {
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const attempt = useRef(0);
  useEffect(() => () => { attempt.current += 1; }, []);

  const prepare = useCallback(async () => {
    const id = ++attempt.current;
    setState("loading");
    try {
      await prepareVietNote();
      if (id !== attempt.current) return false;
      setState("idle");
      return true;
    } catch (error) {
      console.warn("[VietNote] Preparation failed:", error);
      if (id === attempt.current) setState("error");
      return false;
    }
  }, []);

  const clear = useCallback(() => {
    attempt.current += 1;
    setState("idle");
  }, []);

  const fail = useCallback(() => { setState("error"); }, []);
  return { state, prepare, clear, fail };
}

export function useInitialVietNote(language: string | undefined, active: boolean) {
  const { stt } = useVoicePreferences();
  const [allowed, setAllowed] = useState(false);
  const { state, prepare, clear } = useVietNotePreparation();
  const blocked = active && Boolean(language && usesVietNote(language, stt)) && !allowed;
  useEffect(() => {
    if (!blocked) return;
    let current = true;
    void prepare().then((ready) => { if (current && ready) setAllowed(true); });
    return () => { current = false; };
  }, [blocked, prepare]);
  const retry = async () => { if (await prepare()) setAllowed(true); };
  const proceed = () => { clear(); setAllowed(true); };
  return { blocked, state: state === "error" ? "error" as const : "loading" as const, retry, proceed };
}
