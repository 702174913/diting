/**
 * 提交前的弹框题目（新后端 /api/client/qc/analyze/popup-questions）。
 * 题目 id 是字符串（P1/P2/...），选项 key 是 A/B/C；答案在提交质检时
 * 通过 popupAnswers 原样带回，前端不写死任何选项。
 */
import type { PopupQuestionResponse } from '@/types/api'

export interface SurveyOption {
  key: string
  label: string
  value?: string
}

export interface SurveyQuestion {
  id: string
  title: string
  options: SurveyOption[]
}

/** 一题的作答：题目 id + 选项 key */
export interface SurveyAnswer {
  questionId: string
  option: string
}

/** 页面内的选择状态：题目 id -> 选项 key */
export type SurveyPicks = Record<string, string>

/** 后端弹框题目 -> 弹层展示结构；原样搬运，不筛选不排序（后端已按 seq 排好） */
export function buildSurveyQuestions(items: PopupQuestionResponse[]): SurveyQuestion[] {
  if (!Array.isArray(items)) {
    return []
  }
  return items
    .filter(item => item && typeof item.id === 'string' && item.id
      && typeof item.question === 'string' && item.question.trim()
      && Array.isArray(item.options) && item.options.length > 0)
    .map(item => ({
      id: item.id,
      title: item.question.trim(),
      options: item.options
        .filter(option => option && typeof option.key === 'string' && option.key
          && typeof option.label === 'string')
        .map(option => ({ key: option.key, label: option.label, value: option.value })),
    }))
    .filter(question => question.options.length > 0)
}

/** 已作答数量：用于「还差 N 题」与提交按钮可用性 */
export function answeredCount(picks: SurveyPicks, questions: SurveyQuestion[]): number {
  return questions.filter(question => picks[question.id] !== undefined).length
}

export function isComplete(picks: SurveyPicks, questions: SurveyQuestion[]): boolean {
  return questions.length > 0 && answeredCount(picks, questions) === questions.length
}

/** 转成提交用的数组：按题目顺序、只带已作答项 */
export function toAnswerList(picks: SurveyPicks, questions: SurveyQuestion[]): SurveyAnswer[] {
  const answers: SurveyAnswer[] = []
  for (const question of questions) {
    const option = picks[question.id]
    if (!option) {
      continue
    }
    answers.push({ questionId: question.id, option })
  }
  return answers
}

/** 转成提交质检需要的 popupAnswers：{ "P1": "B", "P2": "A" }，只带已作答项 */
export function toPopupAnswers(
  picks: SurveyPicks,
  questions: SurveyQuestion[],
): Record<string, string> {
  const result: Record<string, string> = {}
  for (const question of questions) {
    const option = picks[question.id]
    if (option) {
      result[question.id] = option
    }
  }
  return result
}
