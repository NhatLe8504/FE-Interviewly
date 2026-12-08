"use client";

import { usesVietNote } from "@/lib/speech/voicePreferences";
import { useVietNotePreparation } from "@/hooks/useVietNotePreparation";
import { VietNoteChoice, VietNoteStatus } from "./VietNoteControls";

import React, { useState, useRef, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  FileText,
  Link as LinkIcon,
  UploadCloud,
  CheckCircle2,
  Clock,
  Briefcase,
  AlertTriangle,
  Play,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  Loader2,
  Layers,
  ShieldAlert,
  HelpCircle,
  SlidersHorizontal,
  Globe,
  Lock,
  Edit3,
  Bookmark,
  Check,
  Sparkles,
  PenLine,
} from "lucide-react";
import {
  jdInterviewApi,
  subscribeJDProgress,
  JDJobStatusResponse,
  InterviewScriptResult,
  ScriptItem,
  JDVariantV2,
} from "@/services/jdInterviewApi";
import { Button } from "@/components/ui/button";
import { PageMascot } from "@/components/user-component/common/PageMascot";
import styles from "./jdInterviewWorkspace.module.css";

function ScrambleQuestion({ text }: { text: string }) {
  const [visible, setVisible] = useState("");
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setVisible(text);
      return;
    }
    const glyphs = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    let frame = 0;
    setVisible(Array.from(text, (letter) => letter === " " ? letter : glyphs[Math.floor(Math.random() * glyphs.length)]).join(""));
    const timer = window.setInterval(() => {
      frame += 1;
      const revealed = Math.ceil((frame / 12) * text.length);
      setVisible(Array.from(text, (letter, index) =>
        index < revealed || letter === " " ? letter : glyphs[Math.floor(Math.random() * glyphs.length)]
      ).join(""));
      if (frame >= 12) window.clearInterval(timer);
    }, 35);
    return () => window.clearInterval(timer);
  }, [text]);
  return <span aria-label={text} aria-live="off"><span aria-hidden="true">{visible}</span></span>;
}

export function JDInterviewWorkspace() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryJobId = searchParams.get("job_id") || searchParams.get("jobId");

  // Input tabs
  const [activeTab, setActiveTab] = useState<"text" | "url" | "file">("text");

  // Input states
  const [jdText, setJdText] = useState("");
  const [jdUrl, setJdUrl] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Options: default isPublic to FALSE as required
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [isPublic, setIsPublic] = useState(false);

  // Workflow state
  const [jobId, setJobId] = useState<string | null>(queryJobId || null);
  const [prevQueryJobId, setPrevQueryJobId] = useState(queryJobId);
  if (prevQueryJobId !== queryJobId) {
    setPrevQueryJobId(queryJobId);
    if (queryJobId && !jobId) {
      setJobId(queryJobId);
    }
  }
  const [jobState, setJobState] = useState<JDJobStatusResponse | null>(null);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [isStartingSession, setIsStartingSession] = useState(false);
  const vietNote = useVietNotePreparation();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Review & Context editing state
  const [isEditingContext, setIsEditingContext] = useState(false);
  const [editRoleTitle, setEditRoleTitle] = useState("");
  const [editSeniority, setEditSeniority] = useState("junior");
  const [editIndustry, setEditIndustry] = useState("");
  const [editProfessionalDomain, setEditProfessionalDomain] = useState("");
  const [isSubmittingReview, setIsSubmittingReview] = useState(false);

  // Question navigation and filtering
  const [expandedQuestionIdx, setExpandedQuestionIdx] = useState<number | null>(0);
  const [activeStageFilter, setActiveStageFilter] = useState<"all" | "warmup" | "technical" | "closing">("all");
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);

  const syncEditFieldsFromResult = React.useCallback((res: JDJobStatusResponse) => {
    if (!res.result) return;
    if (res.status === "needs_review" || res.status === "COMPLETED") {
      const validLevels = ["intern", "fresher", "junior", "mid", "senior", "lead"];
      const rawLevel = (res.result.seniority || "").toLowerCase();
      setEditRoleTitle(res.result.role || "");
      setEditSeniority(validLevels.includes(rawLevel) ? rawLevel : "junior");
      setEditIndustry(res.result.industry || res.result.context?.industry || "");
      setEditProfessionalDomain(
        res.result.professional_domain || res.result.context?.professional_domain || res.result.industry || ""
      );
    }
  }, []);

  // Status Polling Effect
  useEffect(() => {
    if (!jobId) return;
    if (jobState?.status === "COMPLETED" || jobState?.status === "needs_review" || jobState?.status === "FAILED") return;

    let isStopped = false;
    const fetchStatus = async () => {
      if (isStopped) return;
      try {
        const res = await jdInterviewApi.getJobStatus(jobId);
        if (isStopped) return;
        setJobState(res);

        if (res.result) {
          if (res.result.selected_variant_id && !selectedVariantId) {
            setSelectedVariantId(res.result.selected_variant_id);
          }
          syncEditFieldsFromResult(res);
        }

        if (res.status === "FAILED") {
          setErrorMessage(res.error || "Quá trình phân tích JD không đạt tiêu chuẩn kiểm định chất lượng.");
        }
      } catch (err: any) {
        console.error("Polling error:", err);
        const errStr = String(err?.message || err);
        if (err?.status === 404) {
          isStopped = true;
          clearInterval(interval);
          setJobState(null);
          setJobId(null);
          setErrorMessage("Yêu cầu không hoàn tất nên dữ liệu đã được hoàn tác. Bạn có thể gửi lại JD.");
          router.replace("/practice/new");
        } else if (
          err?.status === 401 ||
          err?.status === 403 ||
          errStr.includes("401") ||
          errStr.includes("403") ||
          errStr.includes("Unauthorized") ||
          errStr.includes("Forbidden") ||
          errStr.includes("đăng nhập")
        ) {
          isStopped = true;
          clearInterval(interval);
          setErrorMessage("Bạn chưa đăng nhập hoặc không có quyền xem tiến trình phân tích JD này.");
        }
      }
    };

    void fetchStatus();
    const interval = setInterval(() => {
      void fetchStatus();
    }, 1200);

    return () => {
      isStopped = true;
      clearInterval(interval);
    };
  }, [jobId, jobState?.status, router, selectedVariantId, syncEditFieldsFromResult]);

  useEffect(() => {
    if (!jobId) return;
    const controller = new AbortController();
    void subscribeJDProgress(jobId, controller.signal, (progress) => {
      if (progress.status === "COMPLETED" || progress.status === "needs_review" || progress.status === "FAILED") {
        void jdInterviewApi.getJobStatus(jobId).then((res) => {
          setJobState(res);
          syncEditFieldsFromResult(res);
        }).catch(() => {});
      } else {
        setJobState((previous) => previous ? { ...previous, ...progress, result: null } : {
          job_id: jobId, status: progress.status || "PENDING", stage: progress.stage || "Đang xử lý...",
          progress_pct: progress.progress_pct || 0, ...progress,
        });
      }
    }).catch((error) => {
      if (!controller.signal.aborted) console.warn("JD progress stream unavailable; polling continues", error);
    });
    return () => controller.abort();
  }, [jobId, syncEditFieldsFromResult]);

  const handleStartGeneration = async () => {
    setErrorMessage(null);
    setIsSubmitting(true);
    setJobState(null);
    setSelectedVariantId(null);
    setJobId(null);

    try {
      let res: JDJobStatusResponse;
      if (activeTab === "text") {
        if (!jdText.trim() || jdText.trim().length < 30) {
          setErrorMessage("Vui lòng nhập nội dung Job Description (tối thiểu 30 ký tự).");
          setIsSubmitting(false);
          return;
        }
        res = await jdInterviewApi.submitText(jdText, durationMinutes, undefined, "vi", isPublic);
      } else if (activeTab === "url") {
        if (!jdUrl.trim() || !jdUrl.startsWith("http")) {
          setErrorMessage("Vui lòng nhập đường link bài đăng tuyển dụng hợp lệ (http hoặc https).");
          setIsSubmitting(false);
          return;
        }
        res = await jdInterviewApi.submitUrl(jdUrl, durationMinutes, undefined, "vi", isPublic);
      } else {
        if (!selectedFile) {
          setErrorMessage("Vui lòng chọn tệp tin JD định dạng PDF, DOCX hoặc TXT.");
          setIsSubmitting(false);
          return;
        }
        res = await jdInterviewApi.submitFile(selectedFile, durationMinutes, undefined, "vi", isPublic);
      }

      setJobId(res.job_id);
      setJobState(res);
    } catch (err: any) {
      const errStr = String(err?.message || err);
      const existingJob = err?.status === 409 ? errStr.match(/job_id=(jd_[a-z0-9]+)/)?.[1] : null;
      if (existingJob) {
        setJobId(existingJob);
        router.replace(`/practice/new?job_id=${existingJob}`);
      } else if (err?.status === 401 || errStr.includes("401") || errStr.includes("Unauthorized")) {
        setErrorMessage("Vui lòng đăng nhập để bắt đầu phân tích và tạo câu hỏi phỏng vấn từ JD.");
      } else {
        setErrorMessage(err?.message || "Không thể gửi yêu cầu tạo phỏng vấn. Vui lòng kiểm tra lại.");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmReview = async () => {
    if (!jobId) return;
    setIsSubmittingReview(true);
    setErrorMessage(null);
    try {
      const updated = await jdInterviewApi.reviewContext(jobId, {
        role_title: editRoleTitle,
        seniority: editSeniority,
        industry: editIndustry,
        professional_domain: editProfessionalDomain,
      });
      setJobState(updated);
      setIsEditingContext(false);
    } catch (err: any) {
      setErrorMessage(err?.message || "Không thể cập nhật thông tin vai trò tuyển dụng.");
    } finally {
      setIsSubmittingReview(false);
    }
  };

  const handleCancelJob = async () => {
    const targetJobId = jobState?.job_id || jobId;
    if (!targetJobId || isCancelling) return;
    setIsCancelling(true);
    setErrorMessage(null);
    try {
      await jdInterviewApi.cancelJob(targetJobId);
      setJobId(null);
      setJobState(null);
      setIsEditingContext(false);
      router.replace("/practice/new");
    } catch (err: any) {
      setErrorMessage(err?.message || "Không thể hủy tiến trình chuẩn bị bộ đề.");
    } finally {
      setIsCancelling(false);
    }
  };

  const handleSelectVariant = async (variantId: string) => {
    if (!jobId) return;
    setErrorMessage(null);
    try {
      await jdInterviewApi.selectVariant(jobId, variantId);
      setSelectedVariantId(variantId);
      const refreshed = await jdInterviewApi.getJobStatus(jobId);
      setJobState(refreshed);
    } catch (err: any) {
      setErrorMessage(err?.message || "Không thể chọn bộ đề này. Hãy thử lại.");
    }
  };

  const handleLaunchInterview = async (mode: "voice" | "text" = "voice") => {
    if (!jobId || isStartingSession) return;
    setIsStartingSession(true);
    try {
      if (mode === "voice" && usesVietNote("vi") && !(await vietNote.prepare())) return;
      const sess = await jdInterviewApi.startSession(
        jobId,
        "text",
        true,
        ["warmup", "technical", "closing"],
        undefined,
        scriptResult?.selected_variant_id || selectedVariantId || undefined
      );
      if (sess && sess.session_id) {
        try {
          sessionStorage.setItem(
            `session_metadata_${sess.session_id}`,
            JSON.stringify({
              roleLabel: sess.role,
              companyName: sess.company_name || "",
              levelLabel: sess.seniority,
              mode,
              bargeInEnabled: true,
              selected_stages: ["warmup", "technical", "closing"],
              totalDurationMinutes: sess.estimated_minutes,
              totalQuestions: sess.total_questions,
            })
          );
        } catch {
          // ignore
        }
        router.push(`/practice/${sess.session_id}`);
      } else {
        setErrorMessage("Không thể khởi tạo phòng phỏng vấn.");
      }
    } catch (err: any) {
      const errStr = String(err?.message || err);
      if (err?.status === 401 || errStr.includes("401")) {
        setErrorMessage("Vui lòng đăng nhập để bắt đầu phiên phỏng vấn này.");
      } else if (err?.status === 403 || errStr.includes("403") || errStr.includes("Forbidden")) {
        setErrorMessage("Bạn không có quyền thực hiện phỏng vấn với bộ đề JD riêng tư này.");
      } else {
        setErrorMessage(err?.message || "Lỗi khi bắt đầu buổi phỏng vấn.");
      }
    } finally {
      setIsStartingSession(false);
    }
  };

  useEffect(() => {
    if (!jobState || ["COMPLETED", "needs_review", "FAILED"].includes(jobState.status)) return;
    setClockNow(Date.now());
    const interval = setInterval(() => setClockNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [jobState?.status, jobState?.job_id]);

  const isGenerating = Boolean(jobState && !["COMPLETED", "needs_review", "FAILED"].includes(jobState.status));
  const startedAt = jobState?.created_at ? Date.parse(jobState.created_at) : NaN;
  const elapsedSeconds = Number.isFinite(startedAt) ? Math.max(0, Math.floor((clockNow - startedAt) / 1000)) : null;
  const elapsedTime = elapsedSeconds === null ? null : `${Math.floor(elapsedSeconds / 60).toString().padStart(2, "0")}:${(elapsedSeconds % 60).toString().padStart(2, "0")}`;
  const scriptResult: InterviewScriptResult | null = isGenerating || jobState?.status === "FAILED" ? null : jobState?.result || null;
  const showInput = !jobId && !isSubmitting;
  const isNeedsReview = jobState?.status === "needs_review";
  const isReviewingContext = isNeedsReview || isEditingContext;
  const displayRole = isReviewingContext && editRoleTitle.trim() ? editRoleTitle.trim() : scriptResult?.role || "";
  const displaySeniority = isReviewingContext && editSeniority ? editSeniority : scriptResult?.seniority || "";
  const displayProfessionalDomain = isReviewingContext
    ? editProfessionalDomain.trim()
    : scriptResult?.professional_domain || scriptResult?.context?.professional_domain || "";
  const displayIndustry = isReviewingContext
    ? editIndustry.trim()
    : scriptResult?.industry || scriptResult?.context?.industry || "";

  const isLegacyJob = Boolean(!isNeedsReview && scriptResult && ((scriptResult.schema_version ?? 1) < 2 || !scriptResult.variants?.length));
  const hasValidatedVariant = Boolean(scriptResult?.variants?.some((variant) => variant.status === "validated"));
  const stageCounts = (scriptResult?.questions || []).reduce((counts, question) => {
    const stage = question.stage_key || (question.section_type === "introduction" ? "warmup" : question.section_type === "closing" ? "closing" : "technical");
    counts[stage] += 1;
    return counts;
  }, { warmup: 0, technical: 0, closing: 0 });

  // Filter questions based on stage tab
  const displayedQuestions = (scriptResult?.questions || []).filter((q) => {
    if (activeStageFilter === "all") return true;
    const stage = q.stage_key || (q.section_type === "introduction" ? "warmup" : q.section_type === "closing" ? "closing" : "technical");
    return stage === activeStageFilter;
  });

  return (
    <div className={styles.workspace}>
      {/* Configuration & Input Card */}
      {showInput && (
        <>
      <div className={styles.introHeader}>
        <div>
          <p className={styles.eyebrow}>MỘT BUỔI LUYỆN, ĐÚNG TRỌNG TÂM</p>
          <h1 className={styles.title}>
            Bắt đầu từ <em>công việc bạn muốn.</em>
          </h1>
          <p className={styles.intro}>
            Thêm mô tả công việc (JD) để AI chuẩn bị bộ câu hỏi theo vị trí và ngành nghề tuyển dụng thực tế.
            Câu hỏi được phân bổ theo 3 chặng: Mở đầu, Chuyên môn thực chiến và Chào kết.
          </p>
        </div>
        <PageMascot size={96} className={styles.mascot} />
      </div>

      <div className={`portal-panel ${styles.card}`}>
        {/* Input Method Tabs */}
        <div className={styles.inputSection}>
          <div className={styles.methodTabs} role="group" aria-label="Nguồn mô tả công việc">
            <Button
              type="button"
              variant="home-tab"
              onClick={() => { setActiveTab("text"); setErrorMessage(null); }}
              aria-pressed={activeTab === "text"}
            >
              <FileText size={16} aria-hidden="true" />
              <span>Dán nội dung JD</span>
            </Button>
            <Button
              type="button"
              variant="home-tab"
              onClick={() => { setActiveTab("url"); setErrorMessage(null); }}
              aria-pressed={activeTab === "url"}
            >
              <LinkIcon size={16} aria-hidden="true" />
              <span>Đường dẫn tuyển dụng</span>
            </Button>
            <Button
              type="button"
              variant="home-tab"
              onClick={() => { setActiveTab("file"); setErrorMessage(null); }}
              aria-pressed={activeTab === "file"}
            >
              <UploadCloud size={16} aria-hidden="true" />
              <span>Tải tệp lên</span>
            </Button>
          </div>

          {/* Tab 1: Raw Text */}
          {activeTab === "text" && (
            <div className="space-y-2">
              <label htmlFor="jd-textarea" className="portal-field-label">
                Nội dung mô tả công việc (JD)
              </label>
              <textarea
                id="jd-textarea"
                rows={7}
                value={jdText}
                onChange={(e) => setJdText(e.target.value)}
                placeholder="Dán toàn bộ nội dung tin tuyển dụng vào đây (Kế toán, Marketing, Phần mềm, Bán hàng, Nhân sự...)"
                className="portal-input"
                aria-describedby="jd-text-help"
              />
              <p id="jd-text-help" className="portal-help-text">Nhập ít nhất 30 ký tự. Nên có vị trí, yêu cầu và trách nhiệm công việc.</p>
            </div>
          )}

          {/* Tab 2: URL */}
          {activeTab === "url" && (
            <div className="space-y-2">
              <label htmlFor="jd-url-input" className="portal-field-label">
                Đường dẫn bài đăng tuyển dụng công khai
              </label>
              <input
                id="jd-url-input"
                type="url"
                value={jdUrl}
                onChange={(e) => setJdUrl(e.target.value)}
                placeholder="https://topcv.vn/viec-lam/... hoặc https://linkedin.com/jobs/view/..."
                className="portal-input"
                aria-describedby="jd-url-help"
              />
              <p id="jd-url-help" className="portal-help-text">
                Dùng đường dẫn công khai. Nếu trang tuyển dụng chặn truy cập, bạn có thể dán nội dung JD trực tiếp.
              </p>
            </div>
          )}

          {/* Tab 3: File Upload */}
          {activeTab === "file" && (
            <div className="space-y-3">
              <input
                type="file"
                ref={fileInputRef}
                className="hidden"
                accept=".pdf,.docx,.txt,.md"
                onChange={(e) => {
                  if (e.target.files && e.target.files[0]) {
                    setSelectedFile(e.target.files[0]);
                  }
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={styles.fileDropzone}
                aria-describedby="jd-file-help"
              >
                <UploadCloud size={24} aria-hidden="true" />
                <span className={styles.fileName}>{selectedFile ? selectedFile.name : "Chọn tệp mô tả công việc"}</span>
                <span id="jd-file-help" className="portal-help-text">PDF, DOCX, TXT hoặc Markdown · Tối đa 5MB</span>
              </button>
            </div>
          )}
        </div>

        <div className={styles.optionsGrid}>
          <div className="space-y-1.5">
            <span className="portal-field-label">Thời lượng dự kiến</span>
            <div className={styles.optionButtons} role="group" aria-label="Thời lượng dự kiến">
              {[30, 45, 60].map((mins) => (
                <Button
                  key={mins}
                  type="button"
                  variant="home-choice"
                  onClick={() => setDurationMinutes(mins)}
                  className="flex-1"
                  aria-pressed={durationMinutes === mins}
                >
                  {mins} phút
                </Button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="portal-field-label">Chế độ chia sẻ</span>
            <div className={styles.optionButtons} role="group" aria-label="Chế độ chia sẻ">
              <Button
                type="button"
                variant="home-choice"
                onClick={() => setIsPublic(false)}
                className="flex-1"
                aria-pressed={!isPublic}
              >
                <Lock size={14} className="mr-1.5 inline-block text-[#64748b]" />
                Riêng tư (Mặc định)
              </Button>
              <Button
                type="button"
                variant="home-choice"
                onClick={() => setIsPublic(true)}
                className="flex-1"
                aria-pressed={isPublic}
              >
                <Globe size={14} className="mr-1.5 inline-block text-[#2563eb]" />
                Chia sẻ cộng đồng
              </Button>
            </div>
          </div>
        </div>

        <div className={styles.roomNote}>
          <p>{isPublic ? "Bộ đề sẽ được chia sẻ cho cộng đồng cùng luyện tập." : "Bộ đề chỉ lưu riêng trong tài khoản của bạn."}</p>
        </div>

        {/* Error Alert */}
        {errorMessage && (
          <div className={styles.errorAlert} role="alert">
            <AlertTriangle size={18} aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Submit Button */}
        <div>
          <Button
            type="button"
            variant="home-primary"
            disabled={isSubmitting || (jobState?.status && !["COMPLETED", "FAILED", "needs_review"].includes(jobState.status))}
            onClick={handleStartGeneration}
            className={styles.submitAction}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                <span>Đang phân tích mô tả công việc...</span>
              </>
            ) : (
              <>
                <Sparkles className="size-4 mr-1.5" />
                <span>Tạo câu hỏi phỏng vấn từ JD</span>
              </>
            )}
          </Button>
        </div>
      </div>

        </>
      )}

      {!showInput && (jobState?.status === "COMPLETED" || jobState?.status === "FAILED") && (
        <Button type="button" variant="home-outline" onClick={() => {
          setJobId(null);
          setJobState(null);
          setSelectedVariantId(null);
          setIsEditingContext(false);
          setErrorMessage(null);
          setJdText("");
          setJdUrl("");
          setSelectedFile(null);
          router.replace("/practice/new");
        }}>
          <RotateCcw size={16} /> Tạo bộ câu hỏi từ JD khác
        </Button>
      )}
      {!showInput && !jobState && (
        <div className={`portal-panel ${styles.card}`} role="status">
          <Loader2 className="size-5 animate-spin" /> Đang tải tiến trình phân tích JD...
        </div>
      )}
      {!showInput && errorMessage && (
        <div className={styles.errorAlert} role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Needs Review Interactive Panel */}
      {(jobState?.status === "needs_review" || isEditingContext) && (
        <div className="p-5 rounded-2xl bg-amber-500/10 border-2 border-amber-500/30 space-y-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="size-6 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h3 className="font-bold text-base text-amber-900 dark:text-amber-200">
                Xác nhận thông tin vai trò phỏng vấn (trước khi sinh câu hỏi)
              </h3>
              <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                Kiểm tra chuyên môn của vị trí, cấp độ và lĩnh vực doanh nghiệp. Sau khi bạn xác nhận, AI mới bắt đầu sinh bộ 25 câu hỏi phù hợp.
              </p>
            </div>
          </div>

          {jobState?.warnings && jobState.warnings.length > 0 && (
            <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/25 space-y-1 text-xs text-amber-900 dark:text-amber-300">
              <span className="font-bold">Lưu ý phát hiện từ JD:</span>
              <ul className="list-disc list-inside space-y-0.5">
                {jobState?.warnings?.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-bold text-foreground">Chức danh công việc</label>
              <input
                type="text"
                value={editRoleTitle}
                onChange={(e) => setEditRoleTitle(e.target.value)}
                placeholder="VD: Chuyên viên Kế toán Tổng hợp"
                className="portal-input text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-foreground">Cấp độ kinh nghiệm</label>
              <select
                value={editSeniority}
                onChange={(e) => setEditSeniority(e.target.value)}
                className="portal-input text-xs"
              >
                <option value="intern">Thực tập sinh (Intern)</option>
                <option value="fresher">Mới tốt nghiệp (Fresher)</option>
                <option value="junior">Junior (1-2 năm)</option>
                <option value="mid">Mid-level (2-4 năm)</option>
                <option value="senior">Senior (4+ năm)</option>
                <option value="lead">Trưởng nhóm / Quản lý (Lead/Manager)</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-foreground">Lĩnh vực công ty (bối cảnh)</label>
              <input
                type="text"
                value={editIndustry}
                onChange={(e) => setEditIndustry(e.target.value)}
                placeholder="VD: Ngân hàng"
                className="portal-input text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-foreground">Chuyên môn vị trí phỏng vấn</label>
              <input type="text" value={editProfessionalDomain} onChange={(e) => setEditProfessionalDomain(e.target.value)} placeholder="VD: Backend / AI Engineering" className="portal-input text-xs" />
            </div>
          </div>

          <div className="flex justify-end items-center gap-2 pt-2">
            {isEditingContext && jobState?.status !== "needs_review" && (
              <Button
                type="button"
                variant="outline"
                disabled={isSubmittingReview}
                onClick={() => {
                  if (jobState) syncEditFieldsFromResult(jobState);
                  setIsEditingContext(false);
                }}
              >
                <span>Đóng</span>
              </Button>
            )}
            {jobState?.status === "needs_review" && (
              <Button
                type="button"
                variant="outline"
                disabled={isCancelling || isSubmittingReview}
                onClick={handleCancelJob}
                className="border-rose-300 text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/40"
              >
                {isCancelling ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    <span>Đang hủy...</span>
                  </>
                ) : (
                  <span>Hủy chuẩn bị</span>
                )}
              </Button>
            )}
            <Button
              type="button"
              variant="home-primary"
              disabled={isSubmittingReview || isCancelling || !editRoleTitle.trim()}
              onClick={handleConfirmReview}
            >
              {isSubmittingReview ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  <span>Đang lưu vai trò...</span>
                </>
              ) : (
                <>
                  <Check className="size-4 mr-1.5" />
                  <span>Xác nhận thông tin vai trò</span>
                </>
              )}
            </Button>
          </div>
        </div>
      )}

      {/* Progress Stepper & Live State */}
      {jobState && jobState.status !== "needs_review" && (
        <div className={`portal-panel ${styles.card}`}>
          <div className={styles.progressHeader}>
            <div className="flex items-center gap-3">
              <div className={styles.progressNumber}>
                {jobState.progress_pct}%
              </div>
              <div className={styles.progressHeading}>
                <h3>{jobState.status === "COMPLETED" ? "Buổi luyện đã sẵn sàng" : "Đang chuẩn bị buổi luyện của bạn"}</h3>
                <p>{jobState.stage}</p>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {jobState.status === "COMPLETED" ? (
                <span className={`${styles.progressStatus} ${styles.statusReady}`}>
                  <CheckCircle2 className="size-3.5" /> Hoàn thành
                </span>
              ) : jobState.status === "FAILED" ? (
                <span className={`${styles.progressStatus} text-rose-600 bg-rose-500/10`}>
                  <AlertTriangle className="size-3.5" /> Không đạt
                </span>
              ) : (
                <span className={styles.progressStatus}>
                  <Loader2 className="size-3.5 animate-spin" /> Đang xử lý
                </span>
              )}

              {jobState.status !== "COMPLETED" && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isCancelling}
                  onClick={handleCancelJob}
                  className="h-8 border-rose-300 text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/40"
                >
                  {isCancelling ? (
                    <>
                      <Loader2 className="size-3.5 animate-spin" />
                      <span>Đang hủy...</span>
                    </>
                  ) : (
                    <span>Hủy chuẩn bị</span>
                  )}
                </Button>
              )}
            </div>
          </div>

          {isGenerating && elapsedTime !== null && (
            <div className="mb-2 text-right text-xs tabular-nums text-muted-foreground" role="timer" aria-label={`Thời gian đã chạy ${elapsedTime}`}>
              Đã chạy {elapsedTime}
            </div>
          )}
          <div className={styles.progressTrack} role="progressbar" aria-valuenow={jobState.progress_pct} aria-valuemin={0} aria-valuemax={100}>
            <div className={styles.progressFill} style={{ width: `${jobState.progress_pct}%` }} />
          </div>

          <div className={styles.stepsGrid}>
            <div className={styles.step} data-complete={jobState.progress_pct >= 10}>
              1. Đọc văn bản JD
            </div>
            <div className={styles.step} data-complete={jobState.progress_pct >= 18}>
              2. Trích xuất năng lực & bằng chứng
            </div>
            <div className={styles.step} data-complete={jobState.progress_pct >= 95}>
              3. Sinh các biến thể bộ đề
            </div>
            <div className={styles.step} data-complete={jobState.progress_pct >= 100}>
              4. Kiểm định chất lượng
            </div>
          </div>
          {isGenerating && (
            <div className={styles.generationPreview}>
              <div className={styles.previewHeader}>
                <span className={styles.writingMascot}><PageMascot size={54} /><PenLine size={22} className={styles.writingPen} /></span>
                <div><strong>Đang viết bộ câu hỏi</strong><p>{jobState.completed_questions ?? 0}/{jobState.total_questions ?? 25} câu đã lưu · Bản xem trước, đang kiểm định</p></div>
              </div>
              <div className={styles.previewList} aria-live="polite" aria-relevant="additions">
                {(jobState.partial_questions || []).map((question, index) => (
                  <div className={styles.previewQuestion} key={`${question.stage_key}-${question.question_text}`}>
                    <span>{index + 1}. {question.stage_key === "warmup" ? "Mở đầu" : question.stage_key === "closing" ? "Kết thúc" : "Chuyên môn"}</span>
                    <ScrambleQuestion text={question.question_text} />
                  </div>
                ))}
                <div className={styles.previewPlaceholder} aria-hidden="true">Câu tiếp theo đang được viết ···················</div>
              </div>
            </div>
          )}
          {jobState.status === "FAILED" && (
            <div role="alert">
              {jobState.error && <p>{jobState.error}</p>}
              <Button type="button" variant="home-outline" onClick={() => setIsEditingContext(true)}>Chỉnh thông tin và thử lại</Button>
            </div>
          )}
        </div>
      )}

      {/* Blueprint & Script Review Section */}
      {scriptResult && (
        <div className={`portal-panel ${styles.card}`}>
          {isGenerating && (
            <div className="mb-5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950" role="status" aria-live="polite">
              Đang sinh từng lô từ JD. Đã có {stageCounts.warmup}/5 câu mở đầu, {stageCounts.technical}/15 câu chuyên môn và {stageCounts.closing}/5 câu kết thúc. Câu hỏi hiển thị là bản nháp; chỉ dùng để luyện tập sau khi kiểm định xong.
            </div>
          )}
          <div className={styles.resultHeader}>
            <div className={styles.resultSummary}>
              <h3 className={styles.resultTitle}>{displayRole}</h3>
              <div className={styles.resultBadges}>
                {displaySeniority && (
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase bg-primary/10 text-primary border border-primary/20">
                    {displaySeniority}
                  </span>
                )}
                {displayProfessionalDomain && (
                  <span className="px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-primary/10 text-primary border border-primary/20">
                    Chuyên môn: {displayProfessionalDomain}
                  </span>
                )}
                {displayIndustry && (
                  <span className="px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-muted text-muted-foreground border">
                    Bối cảnh: {displayIndustry}
                  </span>
                )}
                {isLegacyJob && (
                  <span className="px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
                    Bộ đề cũ · cần tạo lại
                  </span>
                )}
              </div>
              {!isNeedsReview && (scriptResult.total_questions ?? 0) > 0 && (
                <div className={styles.resultMeta}>
                  <span className="flex items-center gap-1.5">
                    <HelpCircle className="size-3.5 shrink-0" />
                    {scriptResult.total_questions} câu {isLegacyJob ? "trong bộ đề cũ" : "trong kho JD (mỗi phiên chọn một phần)"}
                  </span>
                  {scriptResult.estimated_minutes ? (
                    <span className="flex items-center gap-1.5">
                      <Clock className="size-3.5 shrink-0" />
                      ~{scriptResult.estimated_minutes} phút mỗi phiên
                    </span>
                  ) : null}
                </div>
              )}
            </div>

            {!isNeedsReview && (
              <div className={styles.resultToolbar}>
                <div className={styles.resultActions}>
                  {jobState?.can_edit && !isGenerating && (
                    <Button
                      type="button"
                      variant="home-outline"
                      onClick={() => {
                        if (jobState) syncEditFieldsFromResult(jobState);
                        setIsEditingContext(true);
                      }}
                    >
                      Chỉnh chuyên môn & bối cảnh
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="home-primary"
                    disabled={isGenerating || !hasValidatedVariant}
                    onClick={() => router.push(`/practice/setup/${jobId}`)}
                  >
                    <SlidersHorizontal className="size-4" />
                    <span>Thiết lập buổi luyện</span>
                  </Button>

                  <Button
                    type="button"
                    variant="home-outline"
                    disabled={isStartingSession || isGenerating || !hasValidatedVariant}
                    onClick={() => void handleLaunchInterview()}
                  >
                    {isStartingSession ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Play className="size-3.5 fill-current" />
                    )}
                    <span>Vào thẳng phòng</span>
                  </Button>
                </div>
                <VietNoteChoice language="vi" disabled={isStartingSession} />
              </div>
            )}
            <VietNoteStatus state={vietNote.state} onRetry={() => void handleLaunchInterview()}
              onType={() => { vietNote.clear(); void handleLaunchInterview("text"); }}
              onSwitch={() => { vietNote.clear(); void handleLaunchInterview(); }} />
          </div>

          {isLegacyJob && (
            <div className={styles.legacyNotice} role="status">
              Bộ đề này được tạo trước khi có kho câu hỏi 5 mở đầu / 15 chuyên môn / 5 kết thúc. Tỉ lệ 1:4:1 chỉ là phân bổ thời gian. Chọn “Chỉnh chuyên môn & bối cảnh”, kiểm tra JD rồi lưu để tạo lại bộ đề.
            </div>
          )}
          {/* Variants Selector */}
          {scriptResult.variants && scriptResult.variants.length > 1 && (
            <div className="p-3 rounded-xl bg-muted/40 border space-y-2 mb-4">
              <span className="text-xs font-bold text-muted-foreground flex items-center gap-1.5">
                <Layers className="size-3.5" /> Chọn biến thể bộ đề phỏng vấn:
              </span>
              <div className="flex gap-2 flex-wrap">
                {scriptResult.variants.map((v, vIdx) => {
                  const isSelected = (scriptResult.selected_variant_id || selectedVariantId) === v.variant_id;
                  return (
                    <button
                      key={v.variant_id}
                      type="button"
                      onClick={() => handleSelectVariant(v.variant_id)}
                      disabled={v.status !== "validated"}
                      aria-pressed={isSelected}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                        isSelected
                          ? "bg-primary text-primary-foreground border-primary shadow-sm"
                          : "bg-background text-muted-foreground border-border hover:border-primary/50"
                      } ${v.status !== "validated" ? "cursor-not-allowed opacity-50" : ""}`}
                    >
                      Biến thể {vIdx + 1} ({v.status === "validated" ? "Đã kiểm định" : "Bản thảo"} · ĐCL: {Math.round(v.quality_score * 100)}%)
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Stage Tabs Filter */}
          <div className={styles.stageTabs} role="group" aria-label="Lọc câu hỏi theo chặng">
            <span className="text-xs font-bold text-muted-foreground mr-1">Chặng:</span>
            {[
              { id: "all", label: `Tất cả (${scriptResult.questions.length})` },
              { id: "warmup", label: `1. Khởi động (${stageCounts.warmup})` },
              { id: "technical", label: `2. Chuyên môn (${stageCounts.technical})` },
              { id: "closing", label: `3. Kết thúc (${stageCounts.closing})` },
            ].map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setActiveStageFilter(st.id as typeof activeStageFilter)}
                aria-pressed={activeStageFilter === st.id}
                className={styles.stageTab}
              >
                {st.label}
              </button>
            ))}
          </div>

          {/* Questions Accordion List */}
          <div className={styles.questionsList}>
            {displayedQuestions.map((item, idx) => {
              const isExpanded = expandedQuestionIdx === idx;
              const subtypeLabel = {
                introduction: "Mở đầu",
                domain_knowledge: "Nghiệp vụ",
                scenario: "Tình huống",
                behavioral: "Kinh nghiệm thực tế",
                closing: "Chào kết",
              }[item.subtype || ""] || item.section_type;

              return (
                <div key={idx} className={styles.questionCard}>
                  <button
                    type="button"
                    onClick={() => setExpandedQuestionIdx(isExpanded ? null : idx)}
                    className={styles.questionToggle}
                    aria-expanded={isExpanded}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-bold text-primary tabular-nums">
                          #{item.order_index}
                        </span>
                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-primary/10 text-primary border border-primary/20">
                          {subtypeLabel}
                        </span>
                        {item.source === "reviewed_fallback" ? (
                          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
                            Gợi ý rà soát
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
                            Sinh từ JD
                          </span>
                        )}
                        <span className="text-[11px] font-medium text-muted-foreground truncate">
                          {item.competency_name}
                        </span>
                        <span className={styles.difficultyLabel}>Độ khó {item.difficulty}/5</span>
                      </div>
                      <p className={styles.questionTitle}>{item.question_text}</p>
                    </div>

                    <div className="size-6 shrink-0 rounded-full bg-muted/60 flex items-center justify-center text-muted-foreground mt-0.5">
                      {isExpanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                    </div>
                  </button>

                  {isExpanded && (
                    <div className={styles.questionDetails}>
                      {item.rationale && (
                        <div>
                          <span className="font-bold text-muted-foreground text-[11px]">Mục đích câu hỏi từ JD:</span>
                          <p className="text-foreground leading-relaxed mt-0.5">{item.rationale}</p>
                        </div>
                      )}

                      {/* Evidence citation from JD */}
                      {item.jd_evidence_ids && item.jd_evidence_ids.length > 0 && scriptResult.context?.evidence && (
                        <div className="p-2.5 rounded-lg bg-muted/60 border border-border/80 space-y-1 text-xs">
                          <span className="font-bold text-muted-foreground flex items-center gap-1.5">
                            <Bookmark className="size-3.5 text-primary" /> Bằng chứng trích xuất từ JD:
                          </span>
                          {item.jd_evidence_ids.map((evId) => {
                            const foundEv = scriptResult.context?.evidence?.find((e) => e.id === evId);
                            if (!foundEv) return null;
                            return (
                              <p key={evId} className="text-muted-foreground italic pl-3 border-l-2 border-primary/40">
                                &ldquo;{foundEv.quote}&rdquo; ({foundEv.section || "Nội dung JD"})
                              </p>
                            );
                          })}
                        </div>
                      )}

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                        {item.expected_signals && item.expected_signals.length > 0 && (
                          <div className="p-3 rounded-xl bg-emerald-500/5 border border-emerald-500/20 space-y-1">
                            <span className="font-bold text-emerald-700 dark:text-emerald-300 text-[11px] flex items-center gap-1.5">
                              <CheckCircle2 className="size-3.5" /> Tín hiệu mong đợi (Positive Signals)
                            </span>
                            <ul className="list-disc list-inside space-y-0.5 text-[11px] text-muted-foreground">
                              {item.expected_signals.map((sig, sIdx) => (
                                <li key={sIdx}>{sig}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {item.red_flags && item.red_flags.length > 0 && (
                          <div className="p-3 rounded-xl bg-rose-500/5 border border-rose-500/20 space-y-1">
                            <span className="font-bold text-rose-700 dark:text-rose-300 text-[11px] flex items-center gap-1.5">
                              <ShieldAlert className="size-3.5" /> Dấu hiệu cần tránh (Red Flags)
                            </span>
                            <ul className="list-disc list-inside space-y-0.5 text-[11px] text-muted-foreground">
                              {item.red_flags.map((rf, rIdx) => (
                                <li key={rIdx}>{rf}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>

                      {item.sample_good_answer && (
                        <div className="p-3 rounded-xl bg-primary/5 border border-primary/20 space-y-1">
                          <span className="font-bold text-primary text-[11px]">Gợi ý trả lời:</span>
                          <p className="text-[11px] text-muted-foreground leading-relaxed">{item.sample_good_answer}</p>
                        </div>
                      )}

                      {item.follow_up_probes && item.follow_up_probes.length > 0 && (
                        <div className="space-y-1">
                          <span className="font-bold text-muted-foreground text-[11px]">Câu hỏi đào sâu (Follow-up):</span>
                          <ul className="list-disc list-inside space-y-0.5 text-[11px] text-muted-foreground">
                            {item.follow_up_probes.map((probe, pIdx) => (
                              <li key={pIdx}>{probe}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
