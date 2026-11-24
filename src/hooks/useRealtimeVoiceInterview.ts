"use client";
import type { QuestionIntentContext, StageConfigIn } from "@/types/interview";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getStoredToken } from "@/services/apiClient";
import { inferBrowserVoiceGender, inferServerVoiceGender } from "@/lib/speech/browserVoiceGender";
import { setVoiceStatus } from "@/lib/speech/voiceStatus";
import { clampInterviewPlaybackSpeed, DEFAULT_INTERVIEW_PLAYBACK_SPEED, takePrimedInterviewAudioContext } from "@/lib/interviewAudio";

export type AiVoiceState = "idle" | "listening" | "thinking" | "speaking" | "completed";

export interface StageData {
  id: string;
  name: string;
  description: string;
  subtopics: string[];
  index: number;
  total: number;
  is_first: boolean;
  is_last: boolean;
}

export interface ConversationTurn {
  id: string;
  turnNumber: number;
  speaker: "ai" | "user";
  text: string;
  durationSeconds?: number;
  timestamp: string;
  audioUrl?: string | null;
}

export interface StageTransitionProposal {
  kind: "stage" | "end";
  proposalId: string;
  stageVersion: number;
  reason: "ready" | "overtime" | "candidate_welfare";
  remainingRequired: number;
  currentStage: string;
  nextStage: string;
  stageIndex: number;
  totalStages: number;
  stageName: string;
  turnId: number;
  elapsedSeconds: number;
  stageMaxSeconds: number;
  summaryMessage: string;
}

export interface InterviewProgress {
  stage: string;
  completed: number;
  discussed: number;
  total: number;
  ready: boolean;
  remainingRequired: number;
  elapsedSeconds: number;
  targetSeconds: number;
  stageVersion: number;
}

export interface TtsFallbackConsent {
  generationId: string;
  phase: "backup" | "browser";
}

export interface UseRealtimeVoiceInterviewOptions {
  sessionId: string;
  enabled?: boolean;
  roleName?: string;
  level?: string;
  language?: string;
  responseMode?: "voice" | "text";
  voice?: string;
  pitch?: string;
  playbackSpeed?: number;
  selectedStages?: string[];
  stageConfigs?: StageConfigIn[];
  selectedQuestionIds?: (number | string)[];
  bargeInInitial?: boolean;
  personaName?: string;
  companyName?: string;
  mockMode?: "strict" | "guided";
  totalDurationMinutes?: number;
}

/**
 * Gapless Web Audio API player inspired by Xiaozhi ESP32 digital-human StreamingContext.
 * Decodes MP3 sentence packets asynchronously and schedules playback with sample-level accuracy,
 * eliminating the micro-gaps, clicks, and browser audio element stuttering.
 */
class StreamingAudioPlayer {
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private scheduledEndTime = 0;
  private activeSources: AudioBufferSourceNode[] = [];
  private isMuted = false;
  private playbackSpeed = DEFAULT_INTERVIEW_PLAYBACK_SPEED;
  private isExpectingMoreAudio = false;
  private decodeQueue: Promise<void> = Promise.resolve();
  private pendingDecodes = 0;
  private playbackVersion = 0;
  private scheduledSubtitles: { startsAt: number; onStart: () => void }[] = [];
  private endCheckTimer: NodeJS.Timeout | null = null;
  private onPlaybackEnded: (() => void) | null = null;
  private onPlayStateChange: ((isPlaying: boolean) => void) | null = null;

  constructor(
    onPlaybackEnded: () => void,
    onPlayStateChange: (isPlaying: boolean) => void
  ) {
    this.onPlaybackEnded = onPlaybackEnded;
    this.onPlayStateChange = onPlayStateChange;
  }

  public getAudioContext(): AudioContext {
    if (!this.ctx || this.ctx.state === "closed") {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      this.ctx = takePrimedInterviewAudioContext() || new AudioCtx();
    }
    if (!this.gainNode) {
      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.setValueAtTime(this.isMuted ? 0 : 1, this.ctx.currentTime);
      this.gainNode.connect(this.ctx.destination);
    }
    if (!this.analyserNode) {
      this.analyserNode = this.ctx.createAnalyser();
      this.analyserNode.fftSize = 128;
      this.gainNode.connect(this.analyserNode);
    }
    return this.ctx;
  }

  public getAnalyser(): AnalyserNode | null {
    if (!this.analyserNode && typeof window !== "undefined") {
      try {
        this.getAudioContext();
      } catch {}
    }
    return this.analyserNode;
  }

  public setMuted(muted: boolean) {
    this.isMuted = muted;
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setValueAtTime(muted ? 0 : 1, this.ctx.currentTime);
    }
  }

  public setPlaybackSpeed(speed: number) {
    this.playbackSpeed = clampInterviewPlaybackSpeed(speed);
  }

  public isPlaying(): boolean {
    if (this.isExpectingMoreAudio || this.pendingDecodes > 0 || this.activeSources.length > 0) {
      return true;
    }
    if (!this.ctx) return false;
    return this.ctx.currentTime < this.scheduledEndTime;
  }

  public setExpectingMoreAudio(expecting: boolean) {
    this.isExpectingMoreAudio = expecting;
    this.startEndCheck();
  }

  public enqueueBase64(base64Data: string, onStart: (duration: number) => void, onError: () => void): Promise<void> {
    this.isExpectingMoreAudio = true;
    const version = this.playbackVersion;
    this.pendingDecodes += 1;
    this.decodeQueue = this.decodeQueue.then(async () => {
      try {
        if (version === this.playbackVersion) await this.decodeAndSchedule(base64Data, onStart, version);
      } catch (err) {
        console.warn("StreamingAudioPlayer decode/schedule error:", err);
        if (version === this.playbackVersion) onError();
      } finally {
        if (version === this.playbackVersion) {
          this.pendingDecodes -= 1;
          if (this.pendingDecodes === 0 && !this.isExpectingMoreAudio) {
            this.startEndCheck();
          }
        }
      }
    });
    return this.decodeQueue;
  }

  private async decodeAndSchedule(base64Data: string, onStart: (duration: number) => void, version: number): Promise<void> {
    const ctx = this.getAudioContext();
    const binaryString = atob(base64Data);
    const len = binaryString.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }

    // decodeAudioData consumes the buffer, slice to prevent detached buffer issues
    const audioBuffer = await ctx.decodeAudioData(bytes.buffer.slice(0));
    if (version !== this.playbackVersion) return;

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    const playbackSpeed = this.playbackSpeed;
    source.playbackRate.value = playbackSpeed;
    source.connect(this.gainNode!);

    const currentTime = ctx.currentTime;
    const startTime = Math.max(this.scheduledEndTime, currentTime);
    source.start(startTime);
    this.scheduledEndTime = startTime + audioBuffer.duration / playbackSpeed;
    this.activeSources.push(source);
    this.scheduledSubtitles.push({ startsAt: startTime, onStart: () => onStart(audioBuffer.duration / playbackSpeed) });

    if (this.onPlayStateChange) {
      this.onPlayStateChange(true);
    }

    source.onended = () => {
      const idx = this.activeSources.indexOf(source);
      if (idx !== -1) {
        this.activeSources.splice(idx, 1);
      }
    };

    this.startEndCheck();
  }

  private startEndCheck() {
    if (this.endCheckTimer) return;
    this.endCheckTimer = setInterval(() => {
      if (!this.ctx) {
        this.stopEndCheck();
        return;
      }
      if (this.ctx.state === "suspended") return;
      while (this.scheduledSubtitles.length && this.scheduledSubtitles[0].startsAt <= this.ctx.currentTime) {
        this.scheduledSubtitles.shift()?.onStart();
      }
      if (this.isExpectingMoreAudio || this.pendingDecodes > 0) {
        return;
      }
      if (this.ctx.currentTime >= this.scheduledEndTime && this.activeSources.length === 0) {
        this.stopEndCheck();
        if (this.onPlayStateChange) {
          this.onPlayStateChange(false);
        }
        if (this.onPlaybackEnded) {
          this.onPlaybackEnded();
        }
      }
    }, 60);
  }

  private stopEndCheck() {
    if (this.endCheckTimer) {
      clearInterval(this.endCheckTimer);
      this.endCheckTimer = null;
    }
  }

  public stop() {
    this.playbackVersion += 1;
    this.pendingDecodes = 0;
    this.decodeQueue = Promise.resolve();
    this.scheduledSubtitles = [];
    this.isExpectingMoreAudio = false;
    this.stopEndCheck();
    for (const source of this.activeSources) {
      try {
        source.stop();
        source.disconnect();
      } catch {}
    }
    this.activeSources = [];
    if (this.ctx) {
      this.scheduledEndTime = this.ctx.currentTime;
    } else {
      this.scheduledEndTime = 0;
    }
    if (this.onPlayStateChange) {
      this.onPlayStateChange(false);
    }
  }

  public destroy() {
    this.stop();
    if (this.ctx && this.ctx.state !== "closed") {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.gainNode = null;
    this.analyserNode = null;
  }
}

export function useRealtimeVoiceInterview({
  enabled = true,
  sessionId,
  roleName = "Software Engineer",
  level = "Senior",
  language = "vi",
  responseMode = "voice",
  voice,
  pitch = "+0Hz",
  playbackSpeed = DEFAULT_INTERVIEW_PLAYBACK_SPEED,
  selectedStages = ["warmup", "technical", "closing"],
  stageConfigs,
  selectedQuestionIds,
  personaName,
  companyName,
  mockMode: initialMockMode = "guided",
  totalDurationMinutes = 45,
  bargeInInitial = true,
}: UseRealtimeVoiceInterviewOptions) {
  // Connection & Lifecycle State
  const [isConnected, setIsConnected] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [reconnectCount, setReconnectCount] = useState(0);
  const [aiState, setAiState] = useState<AiVoiceState>("idle");
  const [activeVoice, setActiveVoice] = useState<string>(voice || "vi-VN-HoaiMyNeural");
  const [activePitch, setActivePitch] = useState<string>(pitch || "+0Hz");
  const playbackSpeedRef = useRef(clampInterviewPlaybackSpeed(playbackSpeed));
  const [isCompleted, setIsCompleted] = useState(false);
  const [isStoppingSession, setIsStoppingSession] = useState(false);
  const isStoppingSessionRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionDurationSeconds, setSessionDurationSeconds] = useState(0);

  // Stage & Turn Progress
  const [currentStage, setCurrentStage] = useState<StageData>({
    id: selectedStages[0] || "warmup",
    name: "Khởi động & Chào hỏi",
    description: "Chào hỏi, hỏi thăm bối cảnh & thời tiết, giới thiệu bản thân",
    subtopics: ["Chào hỏi mở đầu", "Thời tiết & bối cảnh", "Giới thiệu bản thân"],
    index: 1,
    total: selectedStages.length || 3,
    is_first: true,
    is_last: selectedStages.length <= 1,
  });
  const [stagesList, setStagesList] = useState<any[]>([]);
  const [turnId, setTurnId] = useState(1);
  const [turnInStage, setTurnInStage] = useState(1);
  const [targetTurnsInStage, setTargetTurnsInStage] = useState(2);
  const [currentIntent, setCurrentIntent] = useState<QuestionIntentContext | null>(null);

  // New Adaptive 3-Stage & Mock Mode states
  const [pendingTransition, setPendingTransition] = useState<StageTransitionProposal | null>(null);
  const [interviewProgress, setInterviewProgress] = useState<InterviewProgress | null>(null);
  const [isConfirmingTransition, setIsConfirmingTransition] = useState(false);
  const [currentHint, setCurrentHint] = useState<string | null>(null);
  const [isRequestingHint, setIsRequestingHint] = useState(false);
  const [mockMode, setMockModeState] = useState<"strict" | "guided">(initialMockMode);
  const [stageElapsedSeconds, setStageElapsedSeconds] = useState(0);
  const [stageMaxSeconds, setStageMaxSeconds] = useState(600);

  // Realtime Subtitles & Tokens
  const [currentQuestion, setCurrentQuestion] = useState("");
  const [showTextDuringTtsFallback, setShowTextDuringTtsFallback] = useState(false);
  const showTextDuringTtsFallbackRef = useRef(false);
  const browserFallbackRef = useRef(false);
  const [ttsFallbackConsent, setTtsFallbackConsent] = useState<TtsFallbackConsent | null>(null);
  const ttsFallbackConsentRef = useRef<TtsFallbackConsent | null>(null);
  const [isConfirmingTtsFallback, setIsConfirmingTtsFallback] = useState(false);
  const ttsFallbackStorageKey = `interview_tts_fallback_${sessionId}`;
  const [currentSubtitle, setCurrentSubtitle] = useState("");
  const [spokenText, setSpokenText] = useState("");
  const spokenTextTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const responseModeRef = useRef(responseMode);
  const revealSentence = useCallback((sentence: string, durationSeconds: number) => {
    if (spokenTextTimerRef.current) clearInterval(spokenTextTimerRef.current);
    const words = sentence.trim().split(/\s+/);
    if (!words[0]) return;
    let visible = 1;
    setSpokenText((previous) => previous + (previous ? " " : "") + words[0]);
    if (words.length === 1) return;
    const interval = Math.max(45, Math.min(220, durationSeconds * 1000 / words.length));
    spokenTextTimerRef.current = setInterval(() => {
      visible += 1;
      setSpokenText((previous) => previous + (previous ? " " : "") + words[visible - 1]);
      if (visible >= words.length && spokenTextTimerRef.current) clearInterval(spokenTextTimerRef.current);
    }, interval);
  }, []);
  const [turns, setTurns] = useState<ConversationTurn[]>([]);

  // Audio, Mic & Barge-in Controls
  const [bargeInEnabled, setBargeInEnabled] = useState(bargeInInitial ?? true);
  const [prevBargeInInitial, setPrevBargeInInitial] = useState(bargeInInitial);
  if (prevBargeInInitial !== bargeInInitial) {
    setPrevBargeInInitial(bargeInInitial);
    setBargeInEnabled(bargeInInitial ?? true);
  }
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [isAudioMuted, setIsAudioMuted] = useState(false);
  const [audioBlockedByAutoplay, setAudioBlockedByAutoplay] = useState(false);

  // TTS Engine: cloud providers or local Web Speech API
  const [ttsEngine, setTtsEngineState] = useState<"edge" | "voxelle" | "vieneu" | "browser">("browser");
  const ttsEngineRef = useRef<"edge" | "voxelle" | "vieneu" | "browser">(ttsEngine);

  const [selectedBrowserVoice, setSelectedBrowserVoiceState] = useState<string | null>(null);
  const browserVoiceRef = useRef<string | null>(selectedBrowserVoice);

  const browserTtsPendingCountRef = useRef(0);
  const browserTtsEpochRef = useRef(0);
  const cancelBrowserTts = useCallback(() => {
    browserTtsEpochRef.current += 1;
    browserTtsPendingCountRef.current = 0;
    if (typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const setTtsEngine = useCallback((engine: "edge" | "voxelle" | "vieneu" | "browser") => {
    if (engine === ttsEngineRef.current) return;
    try { sessionStorage.removeItem(ttsFallbackStorageKey); } catch {}
    ttsFallbackConsentRef.current = null;
    setTtsFallbackConsent(null);
    setIsConfirmingTtsFallback(false);
    setTtsEngineState(engine);
    ttsEngineRef.current = engine;
    if (engine !== "browser") {
      cancelBrowserTts();
    }
  }, [cancelBrowserTts, ttsFallbackStorageKey]);

  const setSelectedBrowserVoice = useCallback((voiceName: string | null) => {
    setSelectedBrowserVoiceState(voiceName);
    browserVoiceRef.current = voiceName;
  }, []);

  const playbackAckRef = useRef<() => void>(() => {});
  const missingAudioSentencesRef = useRef<string[]>([]);
  const startMissingAudioRef = useRef<() => boolean>(() => false);
  const isAudioMutedRef = useRef(false);
  const serverHasFinishedTurnRef = useRef<boolean>(false);
  const pendingCompletionRef = useRef(false);
  const submissionPendingRef = useRef(false);

  const speakWithBrowserTTS = useCallback((text: string, expectedGeneration?: string | null) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const clean = text.trim();
    if (!clean) return;
    const epoch = browserTtsEpochRef.current;
    const gen = expectedGeneration ?? activeGenerationRef.current;
    if (
      gen &&
      (ignoredGenerationsRef.current.has(gen) ||
        (activeGenerationRef.current !== null && gen !== activeGenerationRef.current))
    ) {
      return;
    }

    const isStaleUtterance = () =>
      epoch !== browserTtsEpochRef.current ||
      (gen
        ? ignoredGenerationsRef.current.has(gen) ||
          (activeGenerationRef.current !== null && gen !== activeGenerationRef.current)
        : false);

    try {
      const utterance = new SpeechSynthesisUtterance(clean);
      const voices = window.speechSynthesis.getVoices();

      // Xác định chuẩn mã locale theo ngôn ngữ phỏng vấn (mặc định vi-VN)
      const requestedLang = (language || "vi").toLowerCase();
      const targetLocale = requestedLang.startsWith("vi")
        ? "vi-VN"
        : requestedLang.startsWith("en")
        ? "en-US"
        : requestedLang.startsWith("ja")
        ? "ja-JP"
        : requestedLang.startsWith("ko")
        ? "ko-KR"
        : requestedLang.startsWith("zh")
        ? "zh-CN"
        : requestedLang;

      const isViMatch = (v: SpeechSynthesisVoice) => {
        const l = (v.lang || "").toLowerCase().replace(/_/g, "-");
        const n = (v.name || "").toLowerCase();
        return (
          l.startsWith("vi") ||
          n.includes("vietnam") ||
          n.includes("tiếng việt") ||
          n.includes("vietnamese")
        );
      };

      let voiceToUse: SpeechSynthesisVoice | undefined;
      const desiredGender =
        ttsEngineRef.current === "browser"
          ? undefined
          : inferServerVoiceGender(optionsRef.current.voice);
      const localeMatcher = (v: SpeechSynthesisVoice) =>
        targetLocale.startsWith("vi")
          ? isViMatch(v)
          : (v.lang || "").toLowerCase().replace(/_/g, "-").startsWith(targetLocale.slice(0, 2));
      const localeVoices = voices.filter(localeMatcher);

      if (desiredGender) {
        const storedVoice = browserVoiceRef.current
          ? voices.find((v) => v.name === browserVoiceRef.current)
          : undefined;
        if (storedVoice && inferBrowserVoiceGender(storedVoice.name) === desiredGender) {
          voiceToUse = storedVoice;
        } else {
          voiceToUse = localeVoices.find((v) => inferBrowserVoiceGender(v.name) === desiredGender);
        }
      } else if (browserVoiceRef.current) {
        voiceToUse = voices.find((v) => v.name === browserVoiceRef.current);
      }

      if (!voiceToUse) {
        if (targetLocale.startsWith("vi")) {
          voiceToUse =
            (desiredGender === "male"
              ? undefined
              : localeVoices.find((v) => {
                  const n = v.name.toLowerCase();
                  return n.includes("hoài my") || n.includes("hoai my") || n.includes("hoaimy");
                })) ||
            localeVoices.find((v) => {
              const n = v.name.toLowerCase();
              return n.includes("natural") || n.includes("online") || n.includes("google") || n.includes("neural");
            }) || localeVoices[0];
        } else {
          voiceToUse = localeVoices[0];
        }
      }

      // BẮT BUỘC gán utterance.lang để trình duyệt áp dụng đúng bộ phát âm tiếng Việt, không đọc lơ lớ theo chuẩn tiếng Anh
      if (voiceToUse) {
        utterance.voice = voiceToUse;
        utterance.lang = (voiceToUse.lang || targetLocale).replace(/_/g, "-");
      } else {
        utterance.lang = targetLocale;
      }

      const pitchHz = parseInt(activePitch, 10) || 0;
      utterance.pitch = Math.max(0.6, Math.min(1.4, 1.0 + (pitchHz * 0.03)));
      utterance.rate = playbackSpeedRef.current;
      utterance.volume = isAudioMutedRef.current ? 0 : 1;

      browserTtsPendingCountRef.current += 1;

      utterance.onstart = () => {
        if (isStaleUtterance()) {
          window.speechSynthesis?.cancel();
          return;
        }
        setVoiceStatus("tts:browser", "ready");
        revealSentence(clean, Math.max(1, clean.length / (12 * playbackSpeedRef.current)));
        setIsAudioPlaying(true);
        setAiState("speaking");
        setCurrentSubtitle(clean);
      };

      utterance.onend = () => {
        if (epoch !== browserTtsEpochRef.current) return;
        browserTtsPendingCountRef.current = Math.max(0, browserTtsPendingCountRef.current - 1);
        if (browserTtsPendingCountRef.current === 0) {
          playbackAckRef.current();
          setIsAudioPlaying(false);
          setSpokenText("");
          if (spokenTextTimerRef.current) clearInterval(spokenTextTimerRef.current);
          if (pendingCompletionRef.current) {
            setIsCompleted(true);
            setAiState("completed");
          } else if (serverHasFinishedTurnRef.current && !submissionPendingRef.current) {
            setAiState("listening");
          }
        }
      };

      utterance.onerror = (event) => {
        if (epoch !== browserTtsEpochRef.current) return;
        if (event.error !== "canceled" && event.error !== "interrupted") {
          setVoiceStatus("tts:browser", "error");
          setError("Giọng đọc dự phòng không phát được. Phần còn lại vẫn hiển thị bằng chữ.");
        }
        browserTtsPendingCountRef.current = Math.max(0, browserTtsPendingCountRef.current - 1);
        if (browserTtsPendingCountRef.current === 0) {
          playbackAckRef.current();
          setIsAudioPlaying(false);
          setSpokenText("");
          if (spokenTextTimerRef.current) clearInterval(spokenTextTimerRef.current);
          if (pendingCompletionRef.current) {
            setIsCompleted(true);
            setAiState("completed");
          } else if (serverHasFinishedTurnRef.current && !submissionPendingRef.current) {
            setAiState("listening");
          }
        }
      };

      window.speechSynthesis.speak(utterance);
    } catch (err) {
      setVoiceStatus("tts:browser", "error");
      console.warn("Browser SpeechSynthesis error:", err);
      if (epoch === browserTtsEpochRef.current) {
        browserTtsPendingCountRef.current = Math.max(0, browserTtsPendingCountRef.current - 1);
      }
      setError("Giọng đọc dự phòng không phát được. Phần còn lại vẫn hiển thị bằng chữ.");
    }
  }, [activePitch, revealSentence, language]);

  useEffect(() => {
    startMissingAudioRef.current = () => {
      const missing = missingAudioSentencesRef.current;
      if (!missing.length) return false;
      missingAudioSentencesRef.current = [];
      if (typeof window === "undefined" || !window.speechSynthesis) {
        setError("Không thể phát hết giọng AI. Phần còn lại vẫn hiển thị bằng chữ.");
        return false;
      }
      const gen = activeGenerationRef.current;
      missing.forEach((sentence) => speakWithBrowserTTS(sentence, gen));
      return browserTtsPendingCountRef.current > 0;
    };
  });

  // State References for safe async callbacks
  const aiStateRef = useRef<AiVoiceState>("idle");
  const isCompletedRef = useRef<boolean>(false);
  const turnIdRef = useRef<number>(turnId);

  const wsRef = useRef<WebSocket | null>(null);
  const pingIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const reconnectAttemptRef = useRef(0);
  const isManuallyClosedRef = useRef(false);
  const sessionTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Audio subsystem references
  const playerRef = useRef<StreamingAudioPlayer | null>(null);
  const playbackReadyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeGenerationRef = useRef<string | null>(null);
  const ignoredGenerationsRef = useRef(new Set<string>());
  const acknowledgedGenerationRef = useRef<string | null>(null);
  const subtitlesRef = useRef(new Map<string, string>());

  const fullAiTextAccumulatorRef = useRef<string>("");
  const stopAllAudioPlayback = useCallback(() => {
    if (playbackReadyTimerRef.current) {
      clearTimeout(playbackReadyTimerRef.current);
      playbackReadyTimerRef.current = null;
    }
    if (spokenTextTimerRef.current) {
      clearInterval(spokenTextTimerRef.current);
      spokenTextTimerRef.current = null;
    }
    missingAudioSentencesRef.current = [];
    if (playerRef.current) playerRef.current.stop();
    cancelBrowserTts();
    setIsAudioPlaying(false);
    setSpokenText("");
    setCurrentSubtitle("");
  }, [cancelBrowserTts]);
  const questionsPerStage = useMemo(
    () =>
      Object.fromEntries(
        stageConfigs?.length
          ? stageConfigs.map((cfg) => [cfg.stage_key, cfg.max_turns || 2])
          : selectedStages.map((s) => [s, 2])
      ),
    [stageConfigs, selectedStages]
  );

  const optionsRef = useRef({
    roleName,
    level,
    language,
    responseMode,
    voice,
    pitch,
    bargeInEnabled,
    selectedStages,
    questionsPerStage,
    selectedQuestionIds,
    personaName,
    companyName,
    mockMode,
    totalDurationMinutes,
  });

  useEffect(() => {
    playbackSpeedRef.current = clampInterviewPlaybackSpeed(playbackSpeed);
    responseModeRef.current = responseMode;
    ttsEngineRef.current = ttsEngine;
    browserVoiceRef.current = selectedBrowserVoice;
    isAudioMutedRef.current = isAudioMuted;
    aiStateRef.current = aiState;
    isCompletedRef.current = isCompleted;
    turnIdRef.current = turnId;
    isStoppingSessionRef.current = isStoppingSession;
  });

  useEffect(() => {
    optionsRef.current = {
      roleName,
      level,
      language,
      responseMode,
      voice,
      pitch,
      bargeInEnabled,
      selectedStages,
      questionsPerStage,
      selectedQuestionIds,
      personaName,
      companyName,
      mockMode,
      totalDurationMinutes,
    };
  }, [
    roleName,
    level,
    language,
    responseMode,
    voice,
    pitch,
    bargeInEnabled,
    selectedStages,
    questionsPerStage,
    selectedQuestionIds,
    personaName,
    companyName,
    mockMode,
    totalDurationMinutes,
  ]);

  // Session Duration Counter
  useEffect(() => {
    if (isCompleted) {
      if (sessionTimerRef.current) clearInterval(sessionTimerRef.current);
      return;
    }
    if (isConnected) {
      sessionTimerRef.current = setInterval(() => {
        setSessionDurationSeconds((prev) => prev + 1);
        setStageElapsedSeconds((prev) => prev + 1);
      }, 1000);
    }
    return () => {
      if (sessionTimerRef.current) clearInterval(sessionTimerRef.current);
    };
  }, [isCompleted, isConnected]);

  // Send message helper
  const sendMessage = useCallback((payload: any) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    if (isConnected) {
      sendMessage({ type: "config", browser_tts_fallback: ttsEngine === "browser" });
    }
  }, [isConnected, sendMessage, ttsEngine]);

  useEffect(() => {
    if (isConnected) sendMessage({ type: "config", barge_in_enabled: bargeInEnabled });
  }, [bargeInEnabled, isConnected, sendMessage]);

  useEffect(() => {
    playbackAckRef.current = () => {
      const generationId = activeGenerationRef.current;
      if (!generationId || !serverHasFinishedTurnRef.current ||
          acknowledgedGenerationRef.current === generationId ||
          playerRef.current?.isPlaying() || browserTtsPendingCountRef.current > 0) return;
      if (sendMessage({ type: "playback_completed", generation_id: generationId })) {
        acknowledgedGenerationRef.current = generationId;
      }
    };
  });

  useEffect(() => {
    if (enabled && isConnected) sendMessage({ type: "config", language, response_mode: responseMode });
  }, [enabled, isConnected, language, responseMode, sendMessage]);

  // Initialize StreamingAudioPlayer
  useEffect(() => {
    if (typeof window === "undefined") return;

    playerRef.current = new StreamingAudioPlayer(
      () => {
        const hadMissingAudio = missingAudioSentencesRef.current.length > 0;
        if (startMissingAudioRef.current() || browserTtsPendingCountRef.current > 0) return;
        if (hadMissingAudio) {
          setIsAudioPlaying(false);
          setSpokenText("");
          if (spokenTextTimerRef.current) clearInterval(spokenTextTimerRef.current);
        }
        playbackAckRef.current();
        if (pendingCompletionRef.current) {
          setIsCompleted(true);
          setAiState("completed");
          return;
        }
        if (serverHasFinishedTurnRef.current && !isCompletedRef.current) {
          playbackReadyTimerRef.current = setTimeout(() => {
            if (serverHasFinishedTurnRef.current && !isCompletedRef.current &&
                !playerRef.current?.isPlaying() && browserTtsPendingCountRef.current === 0) {
              setAiState("listening");
            }
          }, 400);
        }
      },
      (playing) => {
        if (!playing && !missingAudioSentencesRef.current.length && browserTtsPendingCountRef.current === 0) {
          setIsAudioPlaying(false);
          if (!serverHasFinishedTurnRef.current) setAiState("thinking");
          setSpokenText("");
          if (spokenTextTimerRef.current) clearInterval(spokenTextTimerRef.current);
        }
      }
    );
    playerRef.current.setPlaybackSpeed(playbackSpeedRef.current);

    return () => {
      if (playbackReadyTimerRef.current) clearTimeout(playbackReadyTimerRef.current);
      playerRef.current?.destroy();
      if (spokenTextTimerRef.current) clearInterval(spokenTextTimerRef.current);
      playerRef.current = null;
    };
  }, []);

  useEffect(() => {
    playerRef.current?.setPlaybackSpeed(playbackSpeed);
  }, [playbackSpeed]);

  // Resume audio playback if blocked by browser autoplay policy
  const resumeAudio = useCallback(async () => {
    try {
      const context = playerRef.current?.getAudioContext();
      await context?.resume();
      window.speechSynthesis?.resume();
      setAudioBlockedByAutoplay(context?.state === "suspended");
    } catch {
      setAudioBlockedByAutoplay(true);
      setError("Chưa bật được âm thanh AI. Hãy nhấn bật tiếng một lần nữa.");
    }
  }, []);

  // Toggle speaker mute
  const toggleAudioMute = useCallback(() => {
    setIsAudioMuted((prev) => {
      const next = !prev;
      playerRef.current?.setMuted(next);
      if (next) {
        cancelBrowserTts();
      }
      return next;
    });
  }, [cancelBrowserTts]);

  // Interrupt AI immediately (Xiaozhi Abort / Barge-in)
  const interruptAi = useCallback(() => {
    if (activeGenerationRef.current) ignoredGenerationsRef.current.add(activeGenerationRef.current);
    stopAllAudioPlayback();
    serverHasFinishedTurnRef.current = false;
    if (pendingCompletionRef.current) {
      setIsCompleted(true);
      setAiState("completed");
      return;
    }

    // Send abort to backend to cancel LLM / TTS pipeline
    sendMessage({ type: "abort" });
    aiStateRef.current = "thinking";
    setAiState("thinking");
  }, [sendMessage, stopAllAudioPlayback]);


  // Re-roll current situational question
  const rerollQuestion = useCallback(() => {
    if (!sendMessage({ type: "reroll_question" })) return;
    if (activeGenerationRef.current) {
      ignoredGenerationsRef.current.add(activeGenerationRef.current);
      activeGenerationRef.current = null;
    }
    stopAllAudioPlayback();
    subtitlesRef.current.clear();
    serverHasFinishedTurnRef.current = false;
    submissionPendingRef.current = true;
    setAiState("thinking");
  }, [sendMessage, stopAllAudioPlayback]);

  // Manual Stage Advance
  const skipToNextStage = useCallback(() => {
    sendMessage({ type: "request_stage_transition" });
  }, [sendMessage]);

  // Stage Transition confirmation
  const confirmStageTransition = useCallback(() => {
    if (!pendingTransition || aiStateRef.current !== "listening" ||
        !sendMessage({ type: "stage_transition_confirm", proposal_id: pendingTransition.proposalId,
          stage_version: pendingTransition.stageVersion })) return;
    if (activeGenerationRef.current) {
      ignoredGenerationsRef.current.add(activeGenerationRef.current);
      activeGenerationRef.current = null;
    }
    stopAllAudioPlayback();
    subtitlesRef.current.clear();
    setIsConfirmingTransition(true);
    serverHasFinishedTurnRef.current = false;
    submissionPendingRef.current = true;
    setAiState("thinking");
  }, [sendMessage, pendingTransition, stopAllAudioPlayback]);

  // Stage Transition deferral (user wants to say more)
  const deferStageTransition = useCallback((continueMessage?: string) => {
    if (!pendingTransition || aiStateRef.current !== "listening") return;
    if (!sendMessage({ type: "stage_transition_defer", continue_message: continueMessage,
      proposal_id: pendingTransition.proposalId, stage_version: pendingTransition.stageVersion })) return;
    stopAllAudioPlayback();
  }, [sendMessage, pendingTransition, stopAllAudioPlayback]);

  // Request Hint in Guided Mode
  const requestHint = useCallback(() => {
    setIsRequestingHint(true);
    sendMessage({ type: "request_hint", question_id: currentIntent?.question_id });
  }, [sendMessage, currentIntent?.question_id]);

  // Clear Hint
  const clearHint = useCallback(() => {
    setCurrentHint(null);
  }, []);

  // Change Mock Mode
  const changeMockMode = useCallback((newMode: "strict" | "guided") => {
    setMockModeState(newMode);
    optionsRef.current.mockMode = newMode;
    sendMessage({ type: "config", mock_mode: newMode });
  }, [sendMessage]);

  // End Session Early (requests server stop and awaits server ACK)
  const endSessionEarly = useCallback(() => {
    if (isCompletedRef.current || isStoppingSessionRef.current) return false;
    if (wsRef.current?.readyState !== WebSocket.OPEN) {
      setError("Không thể kết nối đến máy chủ để kết thúc phỏng vấn. Vui lòng kiểm tra kết nối mạng.");
      return false;
    }

    stopAllAudioPlayback();

    const sent = sendMessage({ type: "stop_session" });
    if (sent) {
      isStoppingSessionRef.current = true;
      setIsStoppingSession(true);
      setError(null);
      return true;
    } else {
      setError("Không thể gửi yêu cầu dừng phỏng vấn. Vui lòng thử lại.");
      return false;
    }
  }, [sendMessage, stopAllAudioPlayback]);

  // Send Typed Text Message
  const sendTextMessage = useCallback(
    (text: string, durationSeconds = 0, audioUrl?: string | null) => {
      const clean = text.trim();
      if (!clean || isCompletedRef.current || aiStateRef.current !== "listening" || wsRef.current?.readyState !== WebSocket.OPEN) return false;
      if (!sendMessage({ type: "final_transcript", text: clean, turn_id: turnIdRef.current,
        duration_seconds: durationSeconds })) return false;
      submissionPendingRef.current = true;

      if (activeGenerationRef.current) {
        ignoredGenerationsRef.current.add(activeGenerationRef.current);
        activeGenerationRef.current = null;
      }
      stopAllAudioPlayback();
      subtitlesRef.current.clear();
      serverHasFinishedTurnRef.current = false;
      aiStateRef.current = "thinking";
      setAiState("thinking");

      setTurns((prev) => {
        const curTurnNum = turnIdRef.current;
        const existingIdx = prev.findIndex(
          (t) => t.speaker === "user" && t.turnNumber === curTurnNum
        );
        if (existingIdx !== -1) {
          const updated = [...prev];
          updated[existingIdx] = { ...updated[existingIdx], text: clean, audioUrl: audioUrl ?? updated[existingIdx].audioUrl };
          return updated;
        }
        return [
          ...prev,
          {
            id: `turn-u-${curTurnNum}-${Date.now()}`,
            turnNumber: curTurnNum,
            speaker: "user",
            text: clean,
            durationSeconds,
            audioUrl: audioUrl || null,
            timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          },
        ];
      });

      return true;
    },
    [sendMessage]
  );

  // Change active TTS voice dynamically
  const changeVoice = useCallback(
    (newVoice: string) => {
      if (newVoice !== optionsRef.current.voice) {
        try { sessionStorage.removeItem(ttsFallbackStorageKey); } catch {}
        ttsFallbackConsentRef.current = null;
        setTtsFallbackConsent(null);
        setIsConfirmingTtsFallback(false);
      }
      setActiveVoice(newVoice);
      optionsRef.current.voice = newVoice;
      sendMessage({ type: "config", voice: newVoice });
    },
    [sendMessage, ttsFallbackStorageKey]
  );

  const chooseTtsFallback = useCallback((accepted: boolean) => {
    const offer = ttsFallbackConsentRef.current;
    if (!offer) return;
    if (sendMessage({ type: "tts_fallback_consent", generation_id: offer.generationId, accepted })) {
      setIsConfirmingTtsFallback(true);
    }
  }, [sendMessage]);

  // Change voice pitch dynamically (+/-Hz)
  const changePitch = useCallback(
    (newPitch: string | number) => {
      let formatted = "+0Hz";
      if (typeof newPitch === "number") {
        formatted = newPitch >= 0 ? `+${newPitch}Hz` : `${newPitch}Hz`;
      } else if (typeof newPitch === "string") {
        const clean = newPitch.trim();
        const num = parseInt(clean, 10);
        if (!isNaN(num)) {
          formatted = num >= 0 ? `+${num}Hz` : `${num}Hz`;
        }
      }
      setActivePitch(formatted);
      if (optionsRef.current) {
        optionsRef.current.pitch = formatted;
      }
      sendMessage({ type: "config", pitch: formatted });
    },
    [sendMessage]
  );


  // Update audio URL for turns (e.g. after candidate audio upload)
  const updateTurnAudioUrl = useCallback(
    (speaker: "ai" | "user", targetTurnNumber: number, url: string) => {
      setTurns((prev) =>
        prev.map((t) =>
          t.speaker === speaker && t.turnNumber === targetTurnNumber
            ? { ...t, audioUrl: url }
            : t
        )
      );
    },
    []
  );

  // Toggle Barge-in
  const toggleBargeIn = useCallback(() => {
    setBargeInEnabled((prev) => !prev);
  }, []);

  const getWsUrl = useCallback(() => {
    const token = getStoredToken();
    if (!token) {
      return null;
    }
    const tokenParam = `?token=${encodeURIComponent(token)}`;
    if (process.env.NEXT_PUBLIC_WS_URL) {
      const base = process.env.NEXT_PUBLIC_WS_URL.replace(/\/+$/, "");
      return `${base}/api/v1/voice/ws/${sessionId}${tokenParam}`;
    }
    const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL || process.env.NEXT_PUBLIC_API_URL;
    if (apiBase) {
      const wsBase = apiBase.replace(/^http/, "ws").replace(/\/+$/, "");
      return `${wsBase}/api/v1/voice/ws/${sessionId}${tokenParam}`;
    }
    if (typeof window !== "undefined") {
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const host = window.location.host;
      return `${protocol}//${host}/api/v1/voice/ws/${sessionId}${tokenParam}`;
    }
    return `ws://localhost:8000/api/v1/voice/ws/${sessionId}${tokenParam}`;
  }, [sessionId]);

  // Main WebSocket Lifecycle
  useEffect(() => {
    if (typeof window === "undefined" || !sessionId || !enabled) return;

    isManuallyClosedRef.current = false;

    const cleanupSocket = (socket: WebSocket | null) => {
      if (!socket) return;
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try {
        if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
          socket.close(1000, "Clean cleanup");
        }
      } catch {}
    };

    const connectWebSocket = () => {
      if (isManuallyClosedRef.current || isCompleted) return;

      // Safely close and detach listeners from any previous socket
      cleanupSocket(wsRef.current);

      const wsUrl = getWsUrl();
      if (!wsUrl) {
        setIsConnected(false);
        setIsReconnecting(false);
        setError("Vui lòng đăng nhập để tham gia phiên phỏng vấn.");
        return;
      }
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (wsRef.current !== ws) return;
        ignoredGenerationsRef.current.clear();
        activeGenerationRef.current = null;
        acknowledgedGenerationRef.current = null;
        submissionPendingRef.current = false;
        pendingCompletionRef.current = false;
        serverHasFinishedTurnRef.current = false;
        fullAiTextAccumulatorRef.current = "";
        subtitlesRef.current.clear();
        missingAudioSentencesRef.current = [];
        browserFallbackRef.current = false;
        ttsFallbackConsentRef.current = null;
        setTtsFallbackConsent(null);
        setIsConfirmingTtsFallback(false);
        setAiState("idle");
        setIsConnected(true);
        setIsReconnecting(false);
        reconnectAttemptRef.current = 0;
        setError(null);

        const currentOpts = optionsRef.current;
        let ttsFallbackLock: "backup" | "browser" | null = null;
        try {
          const saved = JSON.parse(sessionStorage.getItem(ttsFallbackStorageKey) || "null");
          if (saved?.voice === currentOpts.voice && (saved?.phase === "backup" || saved?.phase === "browser")) {
            ttsFallbackLock = saved.phase;
          }
        } catch {}
        ws.send(
          JSON.stringify({
            type: "client_ready",
            role_name: currentOpts.roleName,
            level: currentOpts.level,
            language: currentOpts.language,
            response_mode: currentOpts.responseMode,
            browser_tts_fallback: ttsEngineRef.current === "browser",
            tts_fallback_lock: ttsFallbackLock,
            voice: currentOpts.voice,
            pitch: currentOpts.pitch || activePitch,
            barge_in_enabled: currentOpts.bargeInEnabled,
            selected_stages: currentOpts.selectedStages,
            questions_per_stage: currentOpts.questionsPerStage,
            persona_name: currentOpts.personaName,
            company_name: currentOpts.companyName,
            mock_mode: currentOpts.mockMode,
            total_duration_minutes: currentOpts.totalDurationMinutes,
            selected_question_ids: currentOpts.selectedQuestionIds,
          })
        );

        if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
        pingIntervalRef.current = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN && wsRef.current === ws) {
            ws.send(JSON.stringify({ type: "ping" }));
          }
        }, 15000);
      };

      ws.onmessage = (event) => {
        if (wsRef.current !== ws) return;
        try {
          const data = JSON.parse(event.data);
          const type = data.type;
          const generation = data.generation_id as string | undefined;
          if (generation && ignoredGenerationsRef.current.has(generation) && type !== "interrupted" && type !== "tts_fallback_consent_result" && !(type === "state" && data.state === "LISTEN")) return;
          if (generation && type !== "interrupted" && type !== "tts_fallback_consent_result" && !(type === "state" && data.state === "LISTEN") && generation !== activeGenerationRef.current) {
            if (activeGenerationRef.current) {
              ignoredGenerationsRef.current.add(activeGenerationRef.current);
            }
            stopAllAudioPlayback();
            subtitlesRef.current.clear();
            fullAiTextAccumulatorRef.current = "";
            setCurrentQuestion("");
            acknowledgedGenerationRef.current = null;
            serverHasFinishedTurnRef.current = false;
            activeGenerationRef.current = generation;
            browserFallbackRef.current = false;
            showTextDuringTtsFallbackRef.current = false;
            setShowTextDuringTtsFallback(false);
          }

          if (type === "state") {
            const rawState = data.state;
            if (rawState === "LISTEN") {
              serverHasFinishedTurnRef.current = true;
              if (!submissionPendingRef.current && !playerRef.current?.isPlaying() && browserTtsPendingCountRef.current === 0) {
                setAiState("listening");
              }
            } else if (rawState === "THINK") {
              if (activeGenerationRef.current && (!generation || generation !== activeGenerationRef.current)) {
                ignoredGenerationsRef.current.add(activeGenerationRef.current);
                activeGenerationRef.current = null;
              }
              serverHasFinishedTurnRef.current = false;
              acknowledgedGenerationRef.current = null;
              stopAllAudioPlayback();
              subtitlesRef.current.clear();
              fullAiTextAccumulatorRef.current = "";
              setCurrentQuestion("");
              playerRef.current?.setExpectingMoreAudio(responseModeRef.current === "voice");
              setAiState("thinking");
            } else if (rawState === "SPEAK") {
              submissionPendingRef.current = false;
            } else if (rawState === "COMPLETED") {
              pendingCompletionRef.current = true;
              isStoppingSessionRef.current = false;
              setIsStoppingSession(false);
            }

            if (data.turn_id) setTurnId(data.turn_id);
            if (data.current_stage) setCurrentStage(data.current_stage);
            if (data.stages) setStagesList(data.stages);
            if (data.turn_in_stage) setTurnInStage(data.turn_in_stage);
            if (data.target_turns_in_stage) setTargetTurnsInStage(data.target_turns_in_stage);
          } else if (type === "conversation_history") {
            if (Array.isArray(data.turns) && data.turns.length > 0) {
              setTurns((prev) => {
                const merged = [...prev];
                for (const item of data.turns) {
                  const existingIdx = merged.findIndex(
                    (t) => t.speaker === item.speaker && (
                      (item.turnNumber && t.turnNumber === item.turnNumber) ||
                      (item.text && t.text && t.text.trim() === item.text.trim())
                    )
                  );
                  if (existingIdx !== -1) {
                    merged[existingIdx] = {
                      ...merged[existingIdx],
                      turnNumber: item.turnNumber || merged[existingIdx].turnNumber,
                      text: item.text,
                      audioUrl: item.audioUrl || item.audio_url || merged[existingIdx].audioUrl,
                    };
                  } else {
                    merged.push({
                      id: item.id || `turn-${item.speaker}-${item.turnNumber}`,
                      turnNumber: item.turnNumber,
                      speaker: item.speaker,
                      text: item.text,
                      durationSeconds: item.durationSeconds || item.duration_seconds,
                      audioUrl: item.audioUrl || item.audio_url || null,
                      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
                    });
                  }
                }
                return merged;
              });
            }
          } else if (type === "question_context" || type === "question_rerolled") {
            setCurrentHint(null);
            setCurrentIntent({
              question_id: data.question_id,
              question_type: data.question_type || "generic",
              intent: data.topic_label || data.intent || "",
              stage_key: data.stage_key || "",
              difficulty: data.difficulty || 3,
              topic_label: data.topic_label || "",
            });
          } else if (type === "voice_configured") {
            if (data.voice) setActiveVoice(data.voice);
          } else if (type === "pitch_configured") {
            if (data.pitch) setActivePitch(data.pitch);
          } else if (type === "stage_info" || type === "stage_change") {
            setPendingTransition(null);
            setIsConfirmingTransition(false);
            if (type === "stage_change") setCurrentHint(null);
            if (data.current_stage) setCurrentStage(data.current_stage);
            if (data.stages) setStagesList(data.stages);
            if (data.turn_in_stage) setTurnInStage(data.turn_in_stage);
            if (data.target_turns_in_stage) setTargetTurnsInStage(data.target_turns_in_stage);
            if (data.stage_max_seconds) setStageMaxSeconds(data.stage_max_seconds);
            if (data.stage_elapsed_seconds !== undefined) setStageElapsedSeconds(data.stage_elapsed_seconds);
            if (data.mock_mode) setMockModeState(data.mock_mode);
          } else if (type === "interview_progress") {
            setInterviewProgress({
              stage: data.stage, completed: data.completed,
              discussed: typeof data.discussed === "number" ? data.discussed : data.completed,
              total: data.total,
              ready: Boolean(data.ready), remainingRequired: data.remaining_required || 0,
              elapsedSeconds: data.elapsed_seconds || 0, targetSeconds: data.target_seconds || 600,
              stageVersion: data.stage_version,
            });
            setStageElapsedSeconds(data.elapsed_seconds || 0);
            setStageMaxSeconds(data.target_seconds || 600);
            if (typeof data.total_elapsed_seconds === "number") setSessionDurationSeconds(data.total_elapsed_seconds);
          } else if (type === "stage_transition_proposed" || type === "session_end_proposed") {
            setPendingTransition({
              kind: type === "session_end_proposed" ? "end" : "stage",
              proposalId: data.proposal_id,
              stageVersion: data.stage_version,
              reason: data.reason === "candidate_welfare" ? "candidate_welfare" : data.reason === "overtime" ? "overtime" : "ready",
              remainingRequired: data.remaining_required || 0,
              currentStage: data.current_stage || "",
              nextStage: data.next_stage || "",
              stageIndex: data.stage_index || 1,
              totalStages: data.total_stages || 3,
              stageName: data.stage_name || "",
              turnId: data.turn_id || 1,
              elapsedSeconds: data.elapsed_seconds || 0,
              stageMaxSeconds: data.stage_max_seconds || 600,
              summaryMessage: data.summary_message || "",
            });
            setIsConfirmingTransition(false);
          } else if (type === "stage_transition_deferred") {
            setPendingTransition(null);
            setIsConfirmingTransition(false);
          } else if (type === "hint_response") {
            if (!data.turn_id || data.turn_id === turnIdRef.current) {
              setCurrentHint(data.hint_text || "");
            }
            setIsRequestingHint(false);
          } else if (type === "ai_token") {
            fullAiTextAccumulatorRef.current += data.token;
            if (responseModeRef.current === "text" || showTextDuringTtsFallbackRef.current) {
              setCurrentQuestion(fullAiTextAccumulatorRef.current);
            }
          } else if (type === "tts_fallback") {
            if (ttsEngineRef.current !== "browser") setVoiceStatus(`tts:${ttsEngineRef.current}`, "error");
            if (data.phase === "browser") {
              showTextDuringTtsFallbackRef.current = true;
              setShowTextDuringTtsFallback(true);
              setCurrentQuestion(fullAiTextAccumulatorRef.current || data.sentence || "");
              browserFallbackRef.current = true;
              const subGen = generation || activeGenerationRef.current || "";
              const subKey = `${subGen}:${data.sentence_index}`;
              const sentence = subtitlesRef.current.get(subKey) || data.sentence;
              if (sentence && ttsEngineRef.current !== "browser") {
                missingAudioSentencesRef.current.push(sentence);
              }
              subtitlesRef.current.delete(subKey);
            }
          } else if (type === "tts_fallback_consent") {
            if (typeof data.generation_id === "string" && (data.phase === "backup" || data.phase === "browser")) {
              const offer: TtsFallbackConsent = { generationId: data.generation_id, phase: data.phase };
              ttsFallbackConsentRef.current = offer;
              setTtsFallbackConsent(offer);
              setIsConfirmingTtsFallback(false);
            }
          } else if (type === "tts_fallback_consent_result") {
            if (ttsFallbackConsentRef.current?.generationId === data.generation_id) {
              ttsFallbackConsentRef.current = null;
              setTtsFallbackConsent(null);
              setIsConfirmingTtsFallback(false);
              if (data.accepted && (data.phase === "backup" || data.phase === "browser")) {
                try {
                  sessionStorage.setItem(ttsFallbackStorageKey, JSON.stringify({
                    voice: optionsRef.current.voice,
                    phase: data.phase,
                  }));
                } catch {}
              }
            }
          } else if (type === "subtitle") {
            const subGen = generation || activeGenerationRef.current || "";
            const subKey = `${subGen}:${data.sentence_index}`;
            subtitlesRef.current.set(subKey, data.sentence || "");
            if (ttsEngineRef.current === "browser" && data.sentence) {
              speakWithBrowserTTS(data.sentence, subGen);
            } else if (browserFallbackRef.current && data.sentence && responseModeRef.current === "voice") {
              missingAudioSentencesRef.current.push(data.sentence);
              subtitlesRef.current.delete(subKey);
              if (!playerRef.current?.isPlaying()) startMissingAudioRef.current();
            }
          } else if (type === "audio") {
            if (ttsEngineRef.current === "browser") {
              // Bo qua am thanh tu backend khi nguoi dung chon Browser Web Speech API
              return;
            }
            if (data.audio_data && playerRef.current) {
              const engine = ttsEngineRef.current;
              const isFallback = showTextDuringTtsFallbackRef.current;
              if (browserTtsPendingCountRef.current > 0) {
                cancelBrowserTts();
              }
              const context = playerRef.current.getAudioContext();
              if (context.state === "suspended") {
                setAudioBlockedByAutoplay(true);
                void context.resume()
                  .then(() => setAudioBlockedByAutoplay(context.state === "suspended"))
                  .catch(() => setAudioBlockedByAutoplay(true));
              } else {
                setAudioBlockedByAutoplay(false);
              }
              const audioGen = generation || activeGenerationRef.current || "";
              const subKey = `${audioGen}:${data.sentence_index}`;
              const subtitle = subtitlesRef.current.get(subKey) || "";
              void playerRef.current.enqueueBase64(data.audio_data, (duration) => {
                if (audioGen && (ignoredGenerationsRef.current.has(audioGen) || audioGen !== activeGenerationRef.current)) {
                  return;
                }
                if (!isFallback) setVoiceStatus(`tts:${engine}`, "ready");
                setIsAudioPlaying(true);
                setAiState("speaking");
                setCurrentSubtitle(subtitle);
                if (subtitle) revealSentence(subtitle, duration);
              }, () => {
                if (!isFallback) setVoiceStatus(`tts:${engine}`, "error");
              });
              subtitlesRef.current.delete(subKey);
            }
          } else if (type === "interrupted") {
            if (generation) ignoredGenerationsRef.current.add(generation);
            if (activeGenerationRef.current === generation) activeGenerationRef.current = null;
            stopAllAudioPlayback();
            subtitlesRef.current.clear();
            serverHasFinishedTurnRef.current = false;
            if (!submissionPendingRef.current) setAiState("listening");
            fullAiTextAccumulatorRef.current = "";
            setCurrentQuestion("");
          } else if (type === "done") {
            submissionPendingRef.current = false;
            serverHasFinishedTurnRef.current = true;
            const doneGen = generation || activeGenerationRef.current || "";
            const genPrefix = `${doneGen}:`;
            const missingSentences = Array.isArray(data.missing_audio_sentences)
              ? data.missing_audio_sentences
              : [...subtitlesRef.current.entries()]
                  .filter(([key]) => key.startsWith(genPrefix))
                  .sort(([first], [second]) => Number(first.slice(genPrefix.length)) - Number(second.slice(genPrefix.length)))
                  .map(([, sentence]) => sentence);
            if (Array.isArray(data.missing_audio_sentences)) {
              missingAudioSentencesRef.current = ttsEngineRef.current === "browser" || responseModeRef.current !== "voice"
                ? []
                : data.missing_audio_sentences.filter((sentence: unknown): sentence is string => typeof sentence === "string" && Boolean(sentence.trim()));
            } else if (!browserFallbackRef.current) {
              missingAudioSentencesRef.current = ttsEngineRef.current === "browser" || responseModeRef.current !== "voice"
                ? [] : missingSentences.filter((sentence: unknown): sentence is string => typeof sentence === "string" && Boolean(sentence.trim()));
            }
            subtitlesRef.current.clear();
            playerRef.current?.setExpectingMoreAudio(false);
            if (!playerRef.current?.isPlaying()) startMissingAudioRef.current();
            playbackAckRef.current();
            if (ttsEngineRef.current === "browser" && browserTtsPendingCountRef.current === 0 && !playerRef.current?.isPlaying()) {
              setIsAudioPlaying(false);
              setAiState("listening");
            }
            const aiResponse = (data.full_text || fullAiTextAccumulatorRef.current || "").trim();
            if (aiResponse) {
              const targetTurnNum = data.turn_id || turnIdRef.current;
              const aiAudioUrl = data.audio_url || null;
              setTurns((prev) => {
                const existingIdx = prev.findIndex(
                  (t) => t.speaker === "ai" && (
                    (targetTurnNum && t.turnNumber === targetTurnNum) ||
                    t.text.trim() === aiResponse.trim()
                  )
                );
                if (existingIdx !== -1) {
                  const updated = [...prev];
                  updated[existingIdx] = {
                    ...updated[existingIdx],
                    turnNumber: targetTurnNum || updated[existingIdx].turnNumber,
                    text: aiResponse,
                    audioUrl: aiAudioUrl || updated[existingIdx].audioUrl,
                  };
                  return updated;
                }
                return [
                  ...prev,
                  {
                    id: `turn-ai-${targetTurnNum}-${Date.now()}`,
                    turnNumber: targetTurnNum,
                    speaker: "ai",
                    text: aiResponse,
                    audioUrl: aiAudioUrl,
                    timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
                  },
                ];
              });
            }
            fullAiTextAccumulatorRef.current = "";
            setCurrentQuestion("");

            if (data.is_completed) {
              try { sessionStorage.removeItem(ttsFallbackStorageKey); } catch {}
              ttsFallbackConsentRef.current = null;
              setTtsFallbackConsent(null);
              pendingCompletionRef.current = true;
              isStoppingSessionRef.current = false;
              setIsStoppingSession(false);
              if (!playerRef.current?.isPlaying() && browserTtsPendingCountRef.current === 0) {
                setIsCompleted(true);
                setAiState("completed");
              }
            } else if (!playerRef.current?.isPlaying() && browserTtsPendingCountRef.current === 0) {
              playbackReadyTimerRef.current = setTimeout(() => {
                if (serverHasFinishedTurnRef.current && !isCompletedRef.current &&
                    !playerRef.current?.isPlaying() && browserTtsPendingCountRef.current === 0) {
                  setAiState("listening");
                }
              }, 400);
            }
          } else if (type === "error") {
            setIsConfirmingTransition(false);
            if (isStoppingSessionRef.current) {
              isStoppingSessionRef.current = false;
              setIsStoppingSession(false);
            }
            if (data.full_text) setCurrentQuestion(data.full_text);
            submissionPendingRef.current = false;
            playerRef.current?.setExpectingMoreAudio(false);
            serverHasFinishedTurnRef.current = true;
            if (!playerRef.current?.isPlaying() && browserTtsPendingCountRef.current === 0) setAiState("listening");
            setError(data.message || "Đã xảy ra lỗi trong phiên phỏng vấn.");
          }
        } catch (e) {
          console.error("WS Parse error:", e);
        }
      };

      ws.onerror = (e) => {
        if (wsRef.current !== ws) return;
        console.warn("WebSocket error occurred:", e);
      };

      ws.onclose = (event) => {
        if (wsRef.current !== ws) return;
        setIsConnected(false);
        ttsFallbackConsentRef.current = null;
        setTtsFallbackConsent(null);
        setIsConfirmingTtsFallback(false);
        if (isStoppingSessionRef.current && !isCompletedRef.current) {
          isStoppingSessionRef.current = false;
          setIsStoppingSession(false);
          setError("Mất kết nối máy chủ khi đang kết thúc phiên. Vui lòng tải lại trang.");
        }
        submissionPendingRef.current = false;
        setPendingTransition(null);
        setIsConfirmingTransition(false);
        stopAllAudioPlayback();
        if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);

        if (event.code === 1000 || isManuallyClosedRef.current || isCompleted) {
          return;
        }

        // On auth failure or policy close (code 1008, 4401, 4403), stop retrying immediately
        if (event.code === 1008 || event.code === 4401 || event.code === 4403) {
          setIsReconnecting(false);
          setError("Phiên phỏng vấn chưa được xác thực hoặc không hợp lệ. Vui lòng đăng nhập lại.");
          return;
        }

        if (reconnectAttemptRef.current < 5) {
          setIsReconnecting(true);
          reconnectAttemptRef.current += 1;
          setReconnectCount(reconnectAttemptRef.current);
          const backoff = Math.min(1000 * Math.pow(1.5, reconnectAttemptRef.current), 5000);
          reconnectTimeoutRef.current = setTimeout(connectWebSocket, backoff);
        } else {
          setIsReconnecting(false);
          setError("Không thể kết nối đến máy chủ phỏng vấn sau nhiều lần thử. Vui lòng tải lại trang.");
        }
      };
    };

    connectWebSocket();

    return () => {
      isManuallyClosedRef.current = true;
      if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
      stopAllAudioPlayback();
      cleanupSocket(wsRef.current);
      wsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, enabled, getWsUrl, isCompleted]);

  return {
    isConnected,
    isReconnecting,
    reconnectCount,
    aiState,
    isCompleted,
    isStoppingSession,
    error,
    sessionDurationSeconds,
    currentStage,
    stagesList,
    turnId,
    turnInStage,
    targetTurnsInStage,
    currentQuestion,
    showTextDuringTtsFallback,
    ttsFallbackConsent,
    isConfirmingTtsFallback,
    chooseTtsFallback,
    currentSubtitle,
    spokenText,
    turns,
    isAudioPlaying,
    isAudioMuted,
    audioBlockedByAutoplay,
    bargeInEnabled,
    toggleBargeIn,
    toggleAudioMute,
    resumeAudio,
    interruptAi,
    sendTextMessage,
    currentIntent,
    rerollQuestion,
    skipToNextStage,
    endSessionEarly,
    activeVoice,
    changeVoice,
    activePitch,
    changePitch,
    updateTurnAudioUrl,
    // 3-Stage Transition & Adaptive Controls
    pendingTransition,
    interviewProgress,
    isConfirmingTransition,
    confirmStageTransition,
    deferStageTransition,
    currentHint,
    isRequestingHint,
    requestHint,
    clearHint,
    mockMode,
    changeMockMode,
    stageElapsedSeconds,
    stageMaxSeconds,
    ttsEngine,
    setTtsEngine,
    selectedBrowserVoice,
    setSelectedBrowserVoice,
  };
}
