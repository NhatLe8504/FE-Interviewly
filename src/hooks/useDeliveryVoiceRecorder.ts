"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import { DeliveryMetrics, SpeechTurnState, VADConfig } from "@/types/delivery";
import { WebAudioVADAnalyzer } from "@/lib/speech/audioAnalyzer";
import { BrowserSpeechRecognizer } from "@/lib/speech/speechRecognizer";
import { computeDeliveryMetrics } from "@/lib/speech/deliveryAnalyzer";
import { releasePreparedVietNote, startVietNoteCapture, type VietNoteCapture } from "@/lib/speech/vietnote";
import { usesVietNote } from "@/lib/speech/voicePreferences";
import { setVoiceStatus } from "@/lib/speech/voiceStatus";
import { useVietNotePreparation } from "./useVietNotePreparation";

interface UseDeliveryVoiceRecorderOptions {
  language?: string;
  vadConfig?: Partial<VADConfig>;
  onAutoEndDetected?: () => void;
}

export function useDeliveryVoiceRecorder(options: UseDeliveryVoiceRecorderOptions = {}) {
  const { language = "vi-VN", vadConfig, onAutoEndDetected } = options;
  const { state: vietNoteState, prepare, clear: clearVietNote, fail: failVietNote } = useVietNotePreparation();

  const [turnState, setTurnState] = useState<SpeechTurnState>("idle");
  const [recordingSeconds, setRecordingSeconds] = useState<number>(0);
  const [volumeLevel, setVolumeLevel] = useState<number>(0);

  const [transcript, setTranscript] = useState<string>("");
  const [interimTranscript, setInterimTranscript] = useState<string>("");

  const [recordedAudioUrl, setRecordedAudioUrl] = useState<string | null>(null);
  const [recordedAudioBlob, setRecordedAudioBlob] = useState<Blob | null>(null);
  const [deliveryMetrics, setDeliveryMetrics] = useState<DeliveryMetrics | null>(null);

  // References
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const vadAnalyzerRef = useRef<WebAudioVADAnalyzer | null>(null);
  const speechRecognizerRef = useRef<BrowserSpeechRecognizer | null>(null);
  const vietNoteRef = useRef<VietNoteCapture | null>(null);
  const audioUrls = useRef(new Set<string>());
  const captureId = useRef(0);
  const starting = useRef(false);
  const recording = useRef(false);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const startTimeRef = useRef<number>(0);
  const stopPromiseResolverRef = useRef<((val: { url: string; blob: Blob }) => void) | null>(null);

  // Cleanup all media resources safely
  const cleanup = useCallback(() => {
    captureId.current += 1;
    starting.current = false;
    recording.current = false;
    vietNoteRef.current?.abort();
    vietNoteRef.current = null;
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (vadAnalyzerRef.current) {
      vadAnalyzerRef.current.stop();
      vadAnalyzerRef.current = null;
    }
    if (speechRecognizerRef.current) {
      speechRecognizerRef.current.abort();
      speechRecognizerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.onstop = null;
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
      mediaRecorderRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
  }, []);

  useEffect(() => {
    const urls = audioUrls.current;
    return () => {
      cleanup();
      releasePreparedVietNote();
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, [cleanup]);

  const startRecording = useCallback(async () => {
    if (starting.current) return;
    cleanup();
    const local = usesVietNote(language);
    const id = captureId.current;
    starting.current = true;
    if (typeof window === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setVoiceStatus(local ? "stt:vietnote_local" : "stt:browser_speech", "unavailable");
      starting.current = false;
      if (local) failVietNote();
      else alert("Trình duyệt không hỗ trợ truy cập microphone.");
      return;
    }

    try {
      if (local && !(await prepare())) return;
      if (id !== captureId.current) return;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (id !== captureId.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      mediaStreamRef.current = stream;

      // 1. Initialize MediaRecorder for Audio Playback & Enqueue
      audioChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      recorder.onstop = () => {
        if (id !== captureId.current) return;
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType });
        setRecordedAudioBlob(local ? null : blob);
        const url = URL.createObjectURL(blob);
        audioUrls.current.add(url);
        setRecordedAudioUrl(url);
        if (stopPromiseResolverRef.current) {
          stopPromiseResolverRef.current({ url, blob });
          stopPromiseResolverRef.current = null;
        }
      };

      // 2. Initialize VAD Analyzer with State Machine events
      const vad = new WebAudioVADAnalyzer(
        {
          onSpeechStart: () => {
            if (recording.current) setTurnState("speakingDetected");
          },
          onSpeechEnd: () => {
            if (recording.current) setTurnState("paused");
          },
          onVolumeChange: (_rms, normLevel) => {
            setVolumeLevel(normLevel);
          },
          onAutoEndDetected: () => {
            if (recording.current) onAutoEndDetected?.();
          },
        },
        vadConfig
      );
      vadAnalyzerRef.current = vad;
      await vad.start(stream);
      if (id !== captureId.current) return;

      if (local) {
        const capture = await startVietNoteCapture(stream, (final, partial) => {
          setTranscript(final);
          setInterimTranscript(partial);
        }, () => {
          cleanup();
          setTurnState("idle");
          failVietNote();
        });
        if (id !== captureId.current) {
          capture.abort();
          return;
        }
        vietNoteRef.current = capture;
      } else {
        const recognizer = new BrowserSpeechRecognizer(
          {
            onFinalTranscript: (finalText) => {
              setVoiceStatus("stt:browser_speech", "ready");
              setTranscript(finalText);
              setInterimTranscript("");
            },
            onInterimTranscript: (interimText) => {
              setInterimTranscript(interimText);
            },
            onError: (err) => {
              setVoiceStatus("stt:browser_speech", "error");
              console.warn("Speech recognizer warning:", err);
            },
          },
          language
        );
        speechRecognizerRef.current = recognizer;
        if (recognizer.provider === "none") setVoiceStatus("stt:browser_speech", "unavailable");
        recognizer.start();
      }

      // 4. Start Elapsed Timer
      recorder.start(250);
      recording.current = true;
      setTurnState("calibrating");
      startTimeRef.current = performance.now();
      setRecordingSeconds(0);
      setTranscript("");
      setInterimTranscript("");
      setDeliveryMetrics(null);
      setRecordedAudioUrl(null);
      setRecordedAudioBlob(null);

      // After calibration period, transition to listening
      setTimeout(() => {
        if (id === captureId.current) setTurnState((prev) => (prev === "calibrating" ? "listening" : prev));
      }, vadConfig?.calibrationMs || 300);

      timerRef.current = setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      if (id !== captureId.current) return;
      cleanup();
      setVoiceStatus(local ? "stt:vietnote_local" : "stt:browser_speech", "error");
      console.error("Microphone access failed:", err);
      if (local) failVietNote();
      else alert("Không thể kết nối microphone. Vui lòng cấp quyền trong trình duyệt.");
      setTurnState("idle");
    } finally {
      if (id === captureId.current) starting.current = false;
    }
  }, [cleanup, language, onAutoEndDetected, vadConfig, prepare, failVietNote]);

  const stopRecording = useCallback(async (): Promise<{
    metrics: DeliveryMetrics | null;
    audioUrl: string | null;
    audioBlob: Blob | null;
    transcript: string;
    recordingSeconds: number;
  }> => {
    if (!recording.current) {
      return { metrics: null, audioUrl: null, audioBlob: null, transcript: "", recordingSeconds: 0 };
    }
    recording.current = false;
    setTurnState("finalizing");
    const totalDurationMs = performance.now() - startTimeRef.current;
    const finalSec = Math.max(1, Math.round(totalDurationMs / 1000));

    // Stop timer
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    // Stop MediaRecorder and await onstop for valid audioUrl
    let finalUrl = recordedAudioUrl;
    let finalBlob = recordedAudioBlob;
    const localCapture = vietNoteRef.current;
    const id = captureId.current;
    const finalVietNote = localCapture?.finish().catch(() => {
      if (id === captureId.current) failVietNote();
      return "";
    });

    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      const waitStop = new Promise<{ url: string; blob: Blob }>((resolve) => {
        stopPromiseResolverRef.current = resolve;
      });
      const timeoutStop = new Promise<{ url: string; blob: Blob }>((resolve) => {
        setTimeout(() => {
          const fallbackBlob = new Blob(audioChunksRef.current, { type: "audio/webm" });
          resolve({ url: recordedAudioUrl || "", blob: fallbackBlob });
        }, 1200);
      });
      try {
        mediaRecorderRef.current.stop();
        const stopped = await Promise.race([waitStop, timeoutStop]);
        finalUrl = stopped.url;
        finalBlob = stopped.blob;
      } catch {
        // ignore
      }
    }

    // Stop Recognizer & await full flushed transcript
    let fullTranscript = "";
    let provider: DeliveryMetrics["transcriptProvider"] = "none";
    if (finalVietNote) {
      fullTranscript = await finalVietNote;
      provider = "vietnote_local";
      vietNoteRef.current = null;
    } else if (speechRecognizerRef.current) {
      fullTranscript = await speechRecognizerRef.current.stop();
      provider = speechRecognizerRef.current.provider;
    }
    if (id !== captureId.current) {
      return { metrics: null, audioUrl: null, audioBlob: null, transcript: "", recordingSeconds: 0 };
    }
    setTranscript(fullTranscript);
    setInterimTranscript("");

    // Get VAD Stats & compute final DeliveryMetrics
    let metrics: DeliveryMetrics | null = null;
    if (vadAnalyzerRef.current) {
      const vadStats = vadAnalyzerRef.current.getStats(totalDurationMs);
      vadAnalyzerRef.current.stop();

      metrics = computeDeliveryMetrics({
        transcript: fullTranscript,
        durationMs: totalDurationMs,
        activeSpeechMs: vadStats.activeSpeechMs,
        pauseDurationsMs: vadStats.pauseDurationsMs,
        longPauseCount: vadStats.longPauseCount,
        maxPauseMs: vadStats.maxPauseMs,
        averagePauseMs: vadStats.averagePauseMs,
        startedSpeakingAtMs: vadStats.startedSpeakingAtMs,
        endSilenceMs: vadStats.endSilenceMs,
        transcriptProvider: provider,
      });

      setDeliveryMetrics(metrics);
    }

    // Release microphone tracks
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }

    setVolumeLevel(0);
    setTurnState("ready");

    return {
      metrics,
      audioUrl: finalUrl,
      audioBlob: localCapture ? null : finalBlob,
      transcript: fullTranscript,
      recordingSeconds: finalSec,
    };
  }, [recordedAudioUrl, recordedAudioBlob, failVietNote]);

  const reset = useCallback(() => {
    cleanup();
    clearVietNote();
    setTurnState("idle");
    setRecordingSeconds(0);
    setVolumeLevel(0);
    setTranscript("");
    setInterimTranscript("");
    setRecordedAudioUrl(null);
    setRecordedAudioBlob(null);
    setDeliveryMetrics(null);
  }, [cleanup, clearVietNote]);

  return {
    turnState,
    isRecording: turnState !== "idle" && turnState !== "ready" && turnState !== "finalizing",
    recordingSeconds,
    volumeLevel,
    transcript,
    interimTranscript,
    recordedAudioUrl,
    recordedAudioBlob,
    deliveryMetrics,
    vietNoteState,
    clearVietNote,
    startRecording,
    stopRecording,
    reset,
  };
}
