import type { QuestionSourceMode, StageConfigIn } from "@/types/interview";

export const PRACTICE_STAGE_ORDER = ["warmup", "technical", "closing"] as const;
export const MAX_STAGE_TURNS = 6;
export const MAX_SESSION_TURNS = 5;
export const MAX_SESSION_TURNS_JD = 25;
export const JD_STAGE_POOL_SIZES: StageTurnBudgets = { warmup: 5, technical: 15, closing: 5 };
const STAGE_TIME_WEIGHTS: StageTurnBudgets = { warmup: 1, technical: 4, closing: 1 };

export type PracticeStageKey = (typeof PRACTICE_STAGE_ORDER)[number];

export type StageSourceModes = Record<PracticeStageKey, QuestionSourceMode>;
export type StageTurnBudgets = Record<PracticeStageKey, number>;
export type StageQuestionSelections = Record<PracticeStageKey, number[]>;

export const DEFAULT_STAGE_SOURCE_MODES: StageSourceModes = {
  warmup: "auto_random",
  technical: "auto_random",
  closing: "auto_random",
};

export const DEFAULT_STAGE_TURN_BUDGETS: StageTurnBudgets = {
  warmup: 1,
  technical: 2,
  closing: 1,
};

export function getJdStageTurnBudgets(durationMinutes: number, selectedStages: readonly PracticeStageKey[]): StageTurnBudgets {
  const totalWeight = selectedStages.reduce((sum, stage) => sum + STAGE_TIME_WEIGHTS[stage], 0);
  return Object.fromEntries(PRACTICE_STAGE_ORDER.map((stage) => {
    const minutes = totalWeight ? durationMinutes * STAGE_TIME_WEIGHTS[stage] / totalWeight : 0;
    return [stage, selectedStages.includes(stage) ? Math.min(JD_STAGE_POOL_SIZES[stage], Math.max(1, Math.round(minutes * 0.3))) : 0];
  })) as StageTurnBudgets;
}

export const DEFAULT_STAGE_QUESTION_SELECTIONS: StageQuestionSelections = {
  warmup: [],
  technical: [],
  closing: [],
};

export function buildStageConfigs(
  selectedStages: readonly string[],
  sourceModes: Record<string, QuestionSourceMode>,
  turnBudgets: Record<string, number>,
  selectedQuestionIds: Record<string, number[]>
): StageConfigIn[] {
  return PRACTICE_STAGE_ORDER.filter((stageKey) => selectedStages.includes(stageKey)).map(
    (stageKey) => {
      const sourceMode = sourceModes[stageKey] ?? "auto_random";
      const questionIds = sourceMode === "auto_random"
        ? []
        : [...new Set(selectedQuestionIds[stageKey] ?? [])];

      return {
        stage_key: stageKey,
        source_mode: sourceMode,
        min_turns: 1,
        max_turns: turnBudgets[stageKey] ?? DEFAULT_STAGE_TURN_BUDGETS[stageKey],
        selected_question_ids: questionIds,
      };
    }
  );
}

export function getPlanValidationError(
  stageConfigs: StageConfigIn[],
  isJdInterview = false
): string | null {
  if (stageConfigs.length === 0) {
    return "Hãy chọn ít nhất một chặng phỏng vấn.";
  }

  const selectedQuestionOwners = new Map<number, string>();
  const configuredStages = new Set<string>();
  let totalTurns = 0;
  const maxAllowedStageTurns = isJdInterview ? JD_STAGE_POOL_SIZES : null;

  for (const stageConfig of stageConfigs) {
    if (!PRACTICE_STAGE_ORDER.includes(stageConfig.stage_key as PracticeStageKey)) {
      return `Chặng ${stageConfig.stage_key} không được hỗ trợ.`;
    }
    if (configuredStages.has(stageConfig.stage_key)) {
      return `Chặng ${stageConfig.stage_key} đang được cấu hình nhiều hơn một lần.`;
    }
    configuredStages.add(stageConfig.stage_key);

    if (
      stageConfig.min_turns < 1 ||
      stageConfig.max_turns < stageConfig.min_turns ||
      stageConfig.max_turns > (maxAllowedStageTurns?.[stageConfig.stage_key as PracticeStageKey] ?? MAX_STAGE_TURNS)
    ) {
      return `Số lượt hỏi của chặng ${stageConfig.stage_key} chưa hợp lệ.`;
    }
    totalTurns += stageConfig.max_turns;

    const questionIds = stageConfig.selected_question_ids ?? [];
    if (
      stageConfig.source_mode === "manual" &&
      questionIds.length < stageConfig.max_turns
    ) {
      return `Chặng ${stageConfig.stage_key} cần chọn tối thiểu ${stageConfig.max_turns} câu hỏi thủ công.`;
    }
    if (isJdInterview && questionIds.length > stageConfig.max_turns) {
      return `Chặng ${stageConfig.stage_key} đã chọn quá số câu cho thời lượng hiện tại.`;
    }
    if (isJdInterview && stageConfig.source_mode === "mixed" && stageConfig.max_turns < 2) {
      return `Chặng ${stageConfig.stage_key} cần tối thiểu 2 câu để kết hợp tự chọn và ngẫu nhiên.`;
    }
    if (isJdInterview && stageConfig.source_mode === "mixed" && questionIds.length >= stageConfig.max_turns) {
      return `Chặng ${stageConfig.stage_key} cần chừa ít nhất một câu để bốc ngẫu nhiên.`;
    }
    if (stageConfig.source_mode === "mixed" && questionIds.length === 0) {
      return `Chặng ${stageConfig.stage_key} ở chế độ kết hợp cần ít nhất một câu hỏi tự chọn.`;
    }

    for (const questionId of questionIds) {
      if (!Number.isInteger(questionId) || questionId < 1) {
        return "Mã câu hỏi trong kế hoạch chưa hợp lệ.";
      }
      const owner = isJdInterview ? undefined : selectedQuestionOwners.get(questionId);
      if (owner && owner !== stageConfig.stage_key) {
        return "Một câu hỏi chỉ được gán cho một chặng trong cùng kế hoạch.";
      }
      if (!isJdInterview) selectedQuestionOwners.set(questionId, stageConfig.stage_key);
    }
  }

  const maxSessionLimit = isJdInterview ? MAX_SESSION_TURNS_JD : MAX_SESSION_TURNS;
  if (totalTurns > maxSessionLimit) {
    return `Tổng lượt hỏi tối đa cho một phiên là ${maxSessionLimit}.`;
  }

  return null;
}

export function getPlanQuestionIds(stageConfigs: StageConfigIn[]): number[] {
  return [...new Set(stageConfigs.flatMap((config) => config.selected_question_ids ?? []))];
}

export function getTotalTurnBudget(stageConfigs: StageConfigIn[]): number {
  return stageConfigs.reduce((total, config) => total + config.max_turns, 0);
}
