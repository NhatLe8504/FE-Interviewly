import { API_BASE_URL, getStoredToken, request } from "./apiClient";

export interface JDEvidenceItem {
  id: string;
  quote: string;
  section?: string;
}

export interface JDContextV2 {
  role_title: string;
  seniority: string;
  industry: string;
  professional_domain?: string;
  domain_confidence: number;
  responsibilities: string[];
  required_skills: string[];
  evidence: JDEvidenceItem[];
  analysis_status: "ready" | "needs_review" | "failed";
  warnings: string[];
}

export interface ScriptItem {
  order_index: number;
  section_type: string;
  competency_name: string;
  question_text: string;
  rationale: string;
  difficulty: number;
  expected_signals: string[];
  red_flags: string[];
  sample_good_answer?: string | null;
  follow_up_probes: string[];
  stage_key?: "warmup" | "technical" | "closing";
  subtype?: string;
  jd_evidence_ids?: string[];
  source?: "generated" | "reviewed_fallback";
}

export interface JDVariantV2 {
  variant_id: string;
  status: "draft" | "validated" | "selected";
  quality_score: number;
  warnings: string[];
  stage_pools: {
    warmup?: ScriptItem[];
    technical?: ScriptItem[];
    closing?: ScriptItem[];
  };
}

export interface InterviewScriptResult {
  script_id: string | null;
  job_id: string;
  role: string;
  seniority: string;
  industry?: string;
  professional_domain?: string;
  company_name?: string;
  company_logo_url?: string | null;
  company_banner_url?: string | null;
  origin_job_id?: string | null;
  skills?: string[];
  is_custom_jd?: boolean;
  focus_areas?: string[];
  total_questions: number;
  estimated_minutes: number;
  questions: ScriptItem[];
  warnings: string[];
  selected_variant_id?: string | null;
  schema_version?: number;
  variants?: JDVariantV2[];
  context?: JDContextV2 | null;
}

export interface JDJobStatusResponse {
  job_id: string;
  status: "PENDING" | "INGESTING" | "NORMALIZED" | "ANALYZING" | "PLANNING" | "GENERATING" | "VALIDATING" | "COMPLETED" | "FAILED" | "RETRYING" | "WAITING_RATE_LIMIT" | "PAUSED_QUOTA" | "needs_review";
  stage: string;
  progress_pct: number;
  created_at?: string | null;
  completed_questions?: number;
  total_questions?: number;
  partial_questions?: ScriptItem[];
  result?: InterviewScriptResult | null;
  error?: string | null;
  warnings?: string[];
  can_edit?: boolean;
}

export interface JDJobSummary {
  job_id: string;
  status: "PENDING" | "INGESTING" | "NORMALIZED" | "ANALYZING" | "PLANNING" | "GENERATING" | "VALIDATING" | "COMPLETED" | "FAILED" | "RETRYING" | "WAITING_RATE_LIMIT" | "PAUSED_QUOTA" | "needs_review";
  stage: string;
  progress_pct: number;
  source_type: string;
  role: string;
  seniority: string;
  company_name: string;
  company_logo_url?: string | null;
  company_banner_url?: string | null;
  origin_job_id?: string | null;
  skills?: string[];
  is_custom_jd?: boolean;
  focus_areas: string[];
  total_questions: number;
  estimated_minutes: number;
  session_id?: number | null;
  created_at?: string | null;
  is_public?: boolean;
  error?: string | null;
  schema_version?: number;
}

export interface JDStartSessionResponse {
  session_id: number;
  first_question: string;
  script_id: string | null;
  variant_id?: string | null;
  role: string;
  seniority: string;
  industry?: string;
  company_name?: string;
  company_logo_url?: string | null;
  origin_job_id?: string | null;
  is_custom_jd?: boolean;
  focus_areas?: string[];
  total_questions: number;
  estimated_minutes: number;
  all_questions: string[];
}

export async function subscribeJDProgress(
  jobId: string,
  signal: AbortSignal,
  onUpdate: (progress: Partial<JDJobStatusResponse>) => void,
): Promise<void> {
  const token = getStoredToken();
  const response = await fetch(`${API_BASE_URL}/api/v1/interviews/from-jd/jobs/${jobId}/status/stream`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal,
    cache: "no-store",
  });
  if (!response.ok || !response.body) throw new Error(`Progress stream HTTP ${response.status}`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const event = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = event.split("\n").find((line) => line.startsWith("data: "));
        if (data) onUpdate(JSON.parse(data.slice(6)) as Partial<JDJobStatusResponse>);
        boundary = buffer.indexOf("\n\n");
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export const jdInterviewApi = {
  getNotifications: () => request<Array<{ job_id: string; message: string }>>(
    "/api/v1/interviews/from-jd/notifications"
  ),
  acknowledgeNotification: (jobId: string) => request<void>(
    `/api/v1/interviews/from-jd/jobs/${encodeURIComponent(jobId)}/notification-read`,
    { method: "POST" }
  ),
  submitText: async (
    text: string,
    durationMinutes = 45,
    difficulty?: number,
    language = "vi",
    isPublic = false
  ): Promise<JDJobStatusResponse> => {
    return request<JDJobStatusResponse>("/api/v1/interviews/from-jd/text", {
      method: "POST",
      body: JSON.stringify({
        text,
        duration_minutes: durationMinutes,
        difficulty,
        language,
        is_public: isPublic,
      }),
    });
  },

  submitUrl: async (
    url: string,
    durationMinutes = 45,
    difficulty?: number,
    language = "vi",
    isPublic = false
  ): Promise<JDJobStatusResponse> => {
    return request<JDJobStatusResponse>("/api/v1/interviews/from-jd/url", {
      method: "POST",
      body: JSON.stringify({
        url,
        duration_minutes: durationMinutes,
        difficulty,
        language,
        is_public: isPublic,
      }),
    });
  },

  submitFile: async (
    file: File,
    durationMinutes = 45,
    difficulty?: number,
    language = "vi",
    isPublic = false
  ): Promise<JDJobStatusResponse> => {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("duration_minutes", durationMinutes.toString());
    if (difficulty) {
      formData.append("difficulty", difficulty.toString());
    }
    formData.append("language", language);
    formData.append("is_public", isPublic ? "true" : "false");

    return request<JDJobStatusResponse>("/api/v1/interviews/from-jd/file", {
      method: "POST",
      body: formData,
    });
  },

  getJobStatus: async (jobId: string): Promise<JDJobStatusResponse> => {
    return request<JDJobStatusResponse>(`/api/v1/interviews/from-jd/jobs/${jobId}/status`, {
      method: "GET",
    });
  },

  cancelJob: async (jobId: string): Promise<{ status: string; job_id: string; message: string }> => {
    return request<{ status: string; job_id: string; message: string }>(
      `/api/v1/interviews/from-jd/jobs/${encodeURIComponent(jobId)}`,
      { method: "DELETE" }
    );
  },

  getMyJobs: async (limit = 30, offset = 0): Promise<JDJobSummary[]> => {
    return request<JDJobSummary[]>(`/api/v1/interviews/from-jd/my-jobs?limit=${limit}&offset=${offset}`, {
      method: "GET",
    });
  },

  getCommunityJobs: async (limit = 30, offset = 0): Promise<JDJobSummary[]> => {
    return request<JDJobSummary[]>(`/api/v1/interviews/from-jd/community-jobs?limit=${limit}&offset=${offset}`, {
      method: "GET",
    });
  },

  reviewContext: async (
    jobId: string,
    payload: {
      role_title?: string;
      seniority?: string;
      industry?: string;
      professional_domain?: string;
      company?: string;
      responsibilities?: string[];
      required_skills?: string[];
    }
  ): Promise<JDJobStatusResponse> => {
    return request<JDJobStatusResponse>(`/api/v1/interviews/from-jd/jobs/${jobId}/review-context`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  selectVariant: async (
    jobId: string,
    variantId: string
  ): Promise<{ status: string; selected_variant_id: string }> => {
    return request<{ status: string; selected_variant_id: string }>(
      `/api/v1/interviews/from-jd/jobs/${jobId}/select-variant`,
      {
        method: "POST",
        body: JSON.stringify({ variant_id: variantId }),
      }
    );
  },

  startSession: async (
    jobId: string,
    mode: "text" | "voice" = "text",
    bargeInEnabled = true,
    selectedStages?: string[],
    stageConfigs?: any[],
    variantId?: string,
    plannedQuestionIds?: string[],
    durationMinutes?: number
  ): Promise<JDStartSessionResponse> => {
    return request<JDStartSessionResponse>(`/api/v1/interviews/from-jd/jobs/${jobId}/start-session`, {
      method: "POST",
      body: JSON.stringify({
        mode,
        barge_in_enabled: bargeInEnabled,
        selected_stages: selectedStages,
        stage_configs: stageConfigs,
        variant_id: variantId,
        planned_question_ids: plannedQuestionIds,
        duration_minutes: durationMinutes,
      }),
    });
  },
};
