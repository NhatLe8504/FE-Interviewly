"use client";

import { getVoicePreferences, usesVietNote } from "@/lib/speech/voicePreferences";
import { useVietNotePreparation } from "@/hooks/useVietNotePreparation";
import { VietNoteChoice, VietNoteStatus } from "@/components/user-component/practice/VietNoteControls";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Briefcase, Coffee, Handshake } from "lucide-react";
import { PRE_MADE_INTERVIEWS, type PreMadeInterview } from "@/data/mockInterviews";
import type { QuestionOut, QuestionType } from "@/types/catalog";
import { ApiError } from "@/services/apiClient";
import { interviewApi } from "@/services/interviewApi";
import { jdInterviewApi } from "@/services/jdInterviewApi";
import { voiceApi } from "@/services/voiceApi";
import { useEffect } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { CandidatePreferencePanel } from "./components/CandidatePreferencePanel";
import { InterviewProfile } from "./components/InterviewProfile";
import { PlanSummary } from "./components/PlanSummary";
import { StageConfigEditor, type StageDefinition } from "./components/StageConfigEditor";
import { QuestionBankDrawer } from "./components/QuestionBankDrawer";
import { Button } from "@/components/ui/button";
import { PageMascot } from "@/components/user-component/common/PageMascot";
import { useI18n } from "@/context/I18nContext";
import { getInterviewLanguage, type InterviewLanguage } from "@/lib/interviewLanguages";
import { primeInterviewAudio, releasePrimedInterviewAudio } from "@/lib/interviewAudio";
import {
  buildStageConfigs,
  DEFAULT_STAGE_QUESTION_SELECTIONS,
  DEFAULT_STAGE_SOURCE_MODES,
  DEFAULT_STAGE_TURN_BUDGETS,
  getJdStageTurnBudgets,
  getPlanQuestionIds,
  getPlanValidationError,
  getTotalTurnBudget,
  PRACTICE_STAGE_ORDER,
  type PracticeStageKey,
} from "./setupPlan";
import styles from "./setup.module.css";

const STAGE_DEFINITIONS: readonly StageDefinition[] = [
  {
    id: "warmup",
    label: "Khởi động & Chào hỏi",
    description: "Chào hỏi, tạo không khí cởi mở và giới thiệu bản thân.",
    icon: Coffee,
    color: "#f59e0b",
  },
  {
    id: "technical",
    label: "Phỏng vấn chuyên môn",
    description: "Kinh nghiệm thực tế, kiến thức chuyên môn và tình huống ứng dụng.",
    icon: Briefcase,
    color: "#d98236",
  },
  {
    id: "closing",
    label: "Thỏa thuận & Chào kết",
    description: "Định hướng sự nghiệp, câu hỏi cho nhà tuyển dụng và chào kết.",
    icon: Handshake,
    color: "#10b981",
  },
];

interface PracticeSetupClientProps {
  interviewId: string;
}

function getStartErrorMessage(cause: unknown): string {
  const status = cause instanceof ApiError
    ? cause.status
    : typeof cause === "object" && cause !== null && "status" in cause
      ? Number(cause.status)
      : undefined;
  const detail = typeof cause === "object" && cause !== null && "data" in cause
    ? (cause.data as { detail?: unknown } | undefined)?.detail
    : undefined;

  if (status !== undefined) {
    if (status === 401) return "Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại trước khi bắt đầu.";
    if (status === 403) return "Tài khoản của bạn chưa có quyền tạo phiên phỏng vấn này.";
    if (status === 409 || status === 429) {
      return "Bạn đã chạm giới hạn phiên hiện tại. Hãy kiểm tra gói dịch vụ và thử lại.";
    }
    if (status === 422) {
      const message = typeof detail === "string"
        ? detail
        : cause instanceof Error
          ? cause.message
          : "Dữ liệu gửi lên không hợp lệ.";
      return `Kế hoạch phỏng vấn chưa hợp lệ: ${message}`;
    }
  }

  return cause instanceof Error
    ? cause.message
    : "Không thể tạo phiên phỏng vấn. Vui lòng thử lại.";
}

export function PracticeSetupClient({ interviewId }: PracticeSetupClientProps) {
  const router = useRouter();
  const { locale } = useI18n();
  const preMadeInterview = useMemo(
    () => PRE_MADE_INTERVIEWS.find((item) => item.id === interviewId) ?? null,
    [interviewId]
  );

  const [jdInterview, setJdInterview] = useState<PreMadeInterview | null>(null);
  const [jdRawResult, setJdRawResult] = useState<any>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);
  const [isLoadingJd, setIsLoadingJd] = useState<boolean>(!preMadeInterview);
  const [jdError, setJdError] = useState<string | null>(null);
  const [prevInterviewId, setPrevInterviewId] = useState(interviewId);
  if (prevInterviewId !== interviewId) {
    setPrevInterviewId(interviewId);
    if (!preMadeInterview) {
      setIsLoadingJd(true);
      setJdError(null);
    }
  }

  useEffect(() => {
    if (preMadeInterview) return;

    let mounted = true;

    jdInterviewApi
      .getJobStatus(interviewId)
      .then((data) => {
        if (!mounted) return;
        if (data.status === "COMPLETED" && data.result) {
          const res = data.result;
          setJdRawResult(res);
          const seniorityClean = (
            ["intern", "fresher", "junior", "mid", "senior", "lead"].includes(
              res.seniority?.toLowerCase()
            )
              ? res.seniority.toLowerCase()
              : "junior"
          ) as "junior" | "mid" | "senior" | "lead";

          const adapted: PreMadeInterview = {
            id: interviewId,
            title: res.role || "Software Engineer",
            company: res.company_name || "Theo Job Description của bạn",
            companyBadge: res.origin_job_id ? "Việc làm thực tế" : "JD Custom",
            domain: "Phỏng vấn theo JD ứng tuyển",
            level: seniorityClean,
            levelLabel: res.seniority ? res.seniority.toUpperCase() : "JUNIOR",
            durationMinutes: res.estimated_minutes || 45,
            questionsCount: res.total_questions || (res.questions?.length || 5),
            candidatesPracticed: "1 bạn",
            reviewsCount: 1,
            rating: 5.0,
            imageUrl:
              res.company_banner_url ||
              res.company_logo_url ||
              "https://images.unsplash.com/photo-1516321318423-f06f85e504b3?w=800&auto=format&fit=crop&q=80",
            originJobId: res.origin_job_id || null,
            companyLogoUrl: res.company_logo_url || null,
            companyBannerUrl: res.company_banner_url || null,
            isCustomJd: res.is_custom_jd,
            testimonial: {
              quote:
                "Bộ câu hỏi và thang điểm năng lực được AI bóc tách chính xác từ bản mô tả công việc (JD), kèm tiêu chí chấm điểm chuyên sâu.",
              author: "AI Interview Coach",
              role: "JD Intelligence Engine",
            },
            topics:
              res.skills && res.skills.length > 0
                ? res.skills
                : res.focus_areas && res.focus_areas.length > 0
                ? res.focus_areas
                : ["Kỹ năng chuyên môn", "Kinh nghiệm thực tế", "Xử lý tình huống thực tế"],
            category: "software",
            sampleQuestions: (res.questions || []).map((q: any, idx: number) => ({
              question_id: q.order_index ?? idx + 1,
              question_text: q.question_text || "",
              star_hint: q.rationale || "Trả lời rõ lập luận và dẫn chứng phù hợp.",
            })),
          };
          setJdInterview(adapted);
          setTotalDurationMinutes(res.estimated_minutes || 45);
          if (res.selected_variant_id) {
            setSelectedVariantId(res.selected_variant_id);
          } else if (res.variants && res.variants.length > 0) {
            setSelectedVariantId(res.variants[0].variant_id);
          }
        } else if (data.status === "FAILED") {
          setJdError(data.error || "Quá trình phân tích JD bị thất bại.");
        } else {
          setJdError("Kịch bản phỏng vấn từ JD đang được xử lý. Vui lòng chờ trong giây lát...");
        }
      })
      .catch((err) => {
        if (mounted) {
          setJdError(err.message || "Không thể tải thông tin buổi phỏng vấn JD này.");
        }
      })
      .finally(() => {
        if (mounted) setIsLoadingJd(false);
      });

    return () => {
      mounted = false;
    };
  }, [interviewId, preMadeInterview]);

  const interview = preMadeInterview || jdInterview;

  const [selectedStages, setSelectedStages] = useState<PracticeStageKey[]>([
    "warmup",
    "technical",
    "closing",
  ]);
  const mode = "text";
  const questionBankLanguage = "vi";
  const [language, setLanguage] = useState<InterviewLanguage>(locale);
  const [bargeInEnabled, setBargeInEnabled] = useState(true);
  const [totalDurationMinutes, setTotalDurationMinutes] = useState<number>(interview?.durationMinutes || 45);
  const [mockMode, setMockMode] = useState<"strict" | "guided">("guided");
  const [stageSourceModes, setStageSourceModes] = useState(DEFAULT_STAGE_SOURCE_MODES);
  const [stageSelectedQuestions, setStageSelectedQuestions] = useState(DEFAULT_STAGE_QUESTION_SELECTIONS);
  const [selectingStageKey, setSelectingStageKey] = useState<PracticeStageKey | null>(null);
  const [isLaunching, setIsLaunching] = useState(false);
  const vietNote = useVietNotePreparation();
  const [setupError, setSetupError] = useState<string | null>(null);

  const isJdInterview = interviewId.startsWith("jd_") || !preMadeInterview;
  const stageTurns = useMemo(
    () => isJdInterview ? getJdStageTurnBudgets(totalDurationMinutes, selectedStages) : DEFAULT_STAGE_TURN_BUDGETS,
    [isJdInterview, selectedStages, totalDurationMinutes]
  );
  const stageConfigs = useMemo(
    () => buildStageConfigs(selectedStages, stageSourceModes, stageTurns, stageSelectedQuestions),
    [selectedStages, stageSelectedQuestions, stageSourceModes, stageTurns]
  );
  const customStageQuestions: QuestionOut[] = useMemo(() => {
    if (!isJdInterview || !jdRawResult || !selectingStageKey) return [];
    const activeVar =
      jdRawResult.variants?.find((v: any) => v.variant_id === selectedVariantId) ||
      jdRawResult.variants?.[0];
    const pool =
      activeVar?.stage_pools?.[selectingStageKey] ||
      jdRawResult.questions?.filter((q: any) => (q.stage_key || q.stage) === selectingStageKey) ||
      [];
    return pool.map((q: any, idx: number) => ({
      question_id: Number(q.order_index ?? idx + 1),
      question_text: q.question_text || q.question || "",
      question_type: (q.subtype === "scenario" ? "situational" : q.subtype === "behavioral" ? "behavioral" : "technical") as QuestionType,
      difficulty: q.difficulty || 3,
      status: "approved" as const,
      is_active: true,
      language: "vi" as const,
    }));
  }, [isJdInterview, jdRawResult, selectingStageKey, selectedVariantId]);
  const planValidationError = useMemo(
    () => getPlanValidationError(stageConfigs, isJdInterview),
    [stageConfigs, isJdInterview]
  );

  const toggleStage = (stageId: PracticeStageKey) => {
    setSelectedStages((current) => {
      if (current.includes(stageId)) {
        return current.length === 1 ? current : current.filter((item) => item !== stageId);
      }
      return PRACTICE_STAGE_ORDER.filter((item) => current.includes(item) || item === stageId);
    });
  };

  const handleStartInterview = async (startMode: "voice" | "text" = usesVietNote(language) ? "voice" : mode) => {
    if (!interview || isLaunching) return;

    setSetupError(null);
    if (planValidationError) {
      setSetupError(planValidationError);
      return;
    }

    primeInterviewAudio();
    setIsLaunching(true);
    if (startMode === "voice" && usesVietNote(language) && !(await vietNote.prepare())) {
      releasePrimedInterviewAudio();
      setIsLaunching(false);
      return;
    }
    const voiceOptionsController = new AbortController();
    const voiceOptionsTimeout = window.setTimeout(() => voiceOptionsController.abort(), 5000);
    const voiceOptionsPromise = voiceApi.getVoiceOptions(language, voiceOptionsController.signal)
      .catch(() => null)
      .finally(() => window.clearTimeout(voiceOptionsTimeout));
    try {
      const selectedQuestionIds = getPlanQuestionIds(stageConfigs);
      let sessionId: number | string | undefined;

      if (interviewId.startsWith("jd_") || !preMadeInterview) {
        const jdSession = await jdInterviewApi.startSession(
          interviewId,
          startMode,
          bargeInEnabled,
          selectedStages,
          stageConfigs,
          selectedVariantId || undefined,
          undefined,
          totalDurationMinutes
        );
        sessionId = jdSession.session_id;
      } else {
        const createdSession = await interviewApi.startSession({
          role_name: interview.title,
          level: interview.level,
          language: questionBankLanguage,
          mode: startMode,
          barge_in_enabled: bargeInEnabled,
          stage_configs: stageConfigs,
          selected_question_ids: selectedQuestionIds,
        });
        sessionId = createdSession.session_id;
      }
      if (sessionId === undefined || sessionId === null || String(sessionId).trim() === "") {
        throw new Error("Backend không trả về mã phiên phỏng vấn hợp lệ.");
      }
      const preloadedVoiceOptions = await voiceOptionsPromise;

      const cachedVoice = getVoicePreferences().tts[language]?.voice;

      try {
        if (interview.originJobId) {
          sessionStorage.setItem("target_origin_job_id", interview.originJobId);
        }
        sessionStorage.setItem(
          `session_metadata_${sessionId}`,
          JSON.stringify({
            roleLabel: interview.title,
            companyName: interview.company,
            domainLabel: interview.domain,
            levelLabel: interview.levelLabel,
            language,
            languageLabel: getInterviewLanguage(language).label,
            mode: startMode,
            voice: cachedVoice,
            preloadedVoiceOptions,
            bargeInEnabled,
            totalDurationMinutes,
            mockMode,
            origin_job_id: interview.originJobId || null,
            company_logo_url: interview.companyLogoUrl || null,
            selected_stages: selectedStages,
            stage_configs: stageConfigs,
            selected_question_ids: selectedQuestionIds,
            totalQuestions: getTotalTurnBudget(stageConfigs),
          })
        );
      } catch {
        // Backend owns session persistence. This isolated cache only provides room labels.
      }

      router.push(`/practice/${sessionId}?language=${language}`);
    } catch (cause) {
      voiceOptionsController.abort();
      releasePrimedInterviewAudio();
      setSetupError(getStartErrorMessage(cause));
      setIsLaunching(false);
    }
  };

  if (isLoadingJd) {
    return (
      <main className={styles.pageShell} style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: "50vh", gap: 16 }}>
        <Loader2 className="size-8 animate-spin text-[#d98236]" />
        <h2 style={{ fontSize: 18, fontWeight: 700 }}>Đang chuẩn bị phòng phỏng vấn theo JD của bạn...</h2>
        <p style={{ color: "var(--ink-soft)", fontSize: 13 }}>Đang tải kịch bản câu hỏi và tiêu chí đánh giá STAR</p>
      </main>
    );
  }

  if (!interview) {
    return (
      <main className={styles.notFound}>
        <h1>{jdError || "Buổi phỏng vấn không tìm thấy"}</h1>
        <p style={{ color: "var(--ink-soft)", fontSize: 13, marginBottom: 16 }}>
          {jdError ? "Vui lòng kiểm tra lại tiến trình tạo kịch bản từ JD hoặc quay lại danh sách." : "Không tìm thấy dữ liệu kịch bản cho buổi phỏng vấn này."}
        </p>
        <div style={{ display: "flex", gap: 12 }}>
          <Link href="/practice">Quay lại danh sách luyện tập</Link>
          {interviewId.startsWith("jd_") && (
            <Link href={`/practice/new?job_id=${interviewId}`} style={{ fontWeight: 600 }}>Xem tiến trình phân tích</Link>
          )}
        </div>
      </main>
    );
  }

  return (
    <main className={styles.pageShell}>
      <div className={styles.topbar}>
        <Button asChild variant="home-quiet" size="home-compact">
          <Link href="/practice">
            <ArrowLeft size={15} aria-hidden="true" />
            Quay lại danh sách
          </Link>
        </Button>
        <PageMascot className={styles.mascot} />
      </div>

      <div className={styles.layout}>
        <InterviewProfile interview={interview} />

        <aside className={`portal-panel ${styles.setupCard}`} aria-label="Thiết lập phỏng vấn">
          <header className={styles.setupHeader}>
            <h1>Thiết lập phỏng vấn</h1>
            <p>Tùy chỉnh phòng phỏng vấn AI trước khi bắt đầu.</p>
          </header>

          <CandidatePreferencePanel
            language={language}
            onLanguageChange={setLanguage}
            bargeInEnabled={bargeInEnabled}
            onBargeInChange={setBargeInEnabled}
            totalDurationMinutes={totalDurationMinutes}
            onTotalDurationMinutesChange={setTotalDurationMinutes}
            mockMode={mockMode}
            onMockModeChange={setMockMode}
          />

          <StageConfigEditor
            stageDefinitions={STAGE_DEFINITIONS}
            selectedStages={selectedStages}
            sourceModes={stageSourceModes}
            turnBudgets={stageTurns}
            selectedQuestionIds={stageSelectedQuestions}
            totalDurationMinutes={totalDurationMinutes}
            onToggleStage={toggleStage}
            onSourceModesChange={setStageSourceModes}
            onChooseQuestions={setSelectingStageKey}
          />

          <VietNoteChoice language={language} disabled={isLaunching} />
          <VietNoteStatus state={vietNote.state} onRetry={() => void handleStartInterview()}
            onType={() => { vietNote.clear(); void handleStartInterview("text"); }}
            onSwitch={() => { vietNote.clear(); void handleStartInterview("voice"); }} />
          <PlanSummary
            stageDefinitions={STAGE_DEFINITIONS}
            selectedStages={selectedStages}
            totalTurns={getTotalTurnBudget(stageConfigs)}
            totalDurationMinutes={totalDurationMinutes}
            isLaunching={isLaunching}
            isPlanValid={!planValidationError}
            validationMessage={planValidationError}
            error={setupError}
            onStart={() => void handleStartInterview()}
          />
        </aside>
      </div>

      {selectingStageKey ? (
        <QuestionBankDrawer
          stageKey={selectingStageKey}
          language={questionBankLanguage}
          selectedQuestionIds={stageSelectedQuestions[selectingStageKey] ?? []}
          customQuestions={isJdInterview ? customStageQuestions : undefined}
          maxSelectable={isJdInterview ? Math.max(0, stageTurns[selectingStageKey] - (stageSourceModes[selectingStageKey] === "mixed" ? 1 : 0)) : undefined}
          onSelectedQuestionIdsChange={(questionIds) =>
            setStageSelectedQuestions((current) => ({
              ...current,
              [selectingStageKey]: questionIds,
            }))
          }
          onClose={() => setSelectingStageKey(null)}
        />
      ) : null}
    </main>
  );
}
