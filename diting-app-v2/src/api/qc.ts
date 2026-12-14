/**
 * 智能质检接口（新后端 /api/client/qc/**）。
 * 状态流：PENDING -> TRANSCRIBING -> WAITING_SPEAKER -> COMPLETED（纯图片任务可能直接完成），
 * 任意处理中状态可转 FAILED（失败自动退回已扣积分）。
 */
import { request } from './request'
import type {
  AnalyzeResponse,
  PopupQuestionResponse,
  QcAnalysisSummaryResponse,
  QcHit,
  QcMediaResponse,
  QcSessionResult,
  ReportDownloadResponse,
} from '@/types/api'

/** 弹框题目：题目与选项都以后端下发为准，前端不写死选项 */
export function fetchPopupQuestions(token: string): Promise<PopupQuestionResponse[]> {
  return request<PopupQuestionResponse[]>({ url: '/api/client/qc/analyze/popup-questions', token })
}

export interface AnalyzePayload {
  audioUploadId?: number
  imageUploadIds?: number[]
  /** 图片 OCR 文本的说话人：agent / customer，默认 agent */
  speaker?: 'agent' | 'customer'
  /** 弹框答案：{ "P1": "B", "P3": "A" } */
  popupAnswers?: Record<string, string>
}

/** 提交智能质检：录音与图片可同时提交，费用合并扣减；积分不足返回 400 */
export function submitAnalyze(payload: AnalyzePayload, token: string): Promise<AnalyzeResponse> {
  return request<AnalyzeResponse>({
    url: '/api/client/qc/analyze',
    method: 'POST',
    token,
    data: payload,
  })
}

/** 我的质检记录：列表只返回摘要 */
export function fetchAnalyzeList(
  token: string,
  page = 0,
  size = 20,
): Promise<{ items: QcAnalysisSummaryResponse[], total: number, page: number, size: number }> {
  return request<{ items: QcAnalysisSummaryResponse[], total: number, page: number, size: number }>({
    url: '/api/client/qc/analyze',
    token,
    query: { page, size },
  })
}

/** 查询任务详情：只能查询自己的任务 */
export function fetchAnalyzeDetail(id: number, token: string): Promise<AnalyzeResponse> {
  return request<AnalyzeResponse>({ url: `/api/client/qc/analyze/${id}`, token })
}

/** 确认说话人并执行质检：仅 WAITING_SPEAKER 状态可调用 */
export function confirmSpeakerMapping(
  id: number,
  speakerMapping: Record<string, 'agent' | 'customer'>,
  token: string,
): Promise<AnalyzeResponse> {
  return request<AnalyzeResponse>({
    url: `/api/client/qc/analyze/${id}/speaker-mapping`,
    method: 'PUT',
    token,
    data: { speakerMapping },
  })
}

/** 查询任务媒体：url 为 OSS 临时签名地址 */
export function fetchAnalyzeMedia(id: number, token: string): Promise<QcMediaResponse[]> {
  return request<QcMediaResponse[]>({ url: `/api/client/qc/analyze/${id}/media`, token })
}

/** 生成 PDF 报告短链：purpose=view 免费预览 / purpose=download 首次扣积分 */
export function createReportToken(
  id: number,
  purpose: 'view' | 'download',
  token: string,
): Promise<ReportDownloadResponse> {
  return request<ReportDownloadResponse>({
    url: `/api/client/qc/analyze/${id}/report-token`,
    method: 'POST',
    token,
    query: { purpose },
  })
}

/* ---------- 规则引擎（供工具与后续页面使用） ---------- */

/** 单句质检 */
export function checkSentence(text: string, speaker: 'agent' | 'customer', token: string): Promise<QcHit[]> {
  return request<QcHit[]>({
    url: '/api/client/qc/check',
    method: 'POST',
    token,
    data: { text, speaker },
  })
}

/** 整通质检 */
export function checkSession(
  segments: { text: string, speaker: 'agent' | 'customer' }[],
  token: string,
): Promise<QcSessionResult> {
  return request<QcSessionResult>({
    url: '/api/client/qc/session',
    method: 'POST',
    token,
    data: { segments },
  })
}
