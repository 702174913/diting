/**
 * 质检记录映射层：把新后端（/api/client/qc/**）的响应整理成页面用的
 * TaskItem / ReportDetail / AssetItem。只搬运后端给出的内容，不推断规则名或评分。
 */
import { ApiError, BASE_URL, unwrapEnvelope } from './request'
import {
  createReportToken,
  fetchAnalyzeDetail,
  fetchAnalyzeList,
  fetchAnalyzeMedia,
} from './qc'
import type {
  AnalyzeResponse,
  AssetItem,
  DeletionStatus,
  MatchItem,
  MatchQuote,
  Paged,
  QcAnalysisSummaryResponse,
  ReportDetail,
  Sentence,
  SpeakerRole,
  TaskItem,
  TaskStatus,
} from '@/types/api'

export type { TaskStatus }

/** 后端 qc_status -> 前端展示状态 */
function mapStatus(status: string): TaskStatus {
  switch (status) {
    case 'PENDING': return 'QUEUED'
    case 'TRANSCRIBING': return 'TRANSCRIBING'
    case 'WAITING_SPEAKER': return 'WAITING_SPEAKER'
    case 'COMPLETED': return 'COMPLETED'
    case 'FAILED': return 'FAILED'
    default: return 'QUEUED'
  }
}

function mapSummary(summary: QcAnalysisSummaryResponse): TaskItem {
  const completed = summary.status === 'COMPLETED'
  return {
    id: summary.id,
    taskId: String(summary.id),
    status: mapStatus(summary.status),
    durationSec: 0,
    createdAt: summary.createdAt ?? '',
    violationCount: completed ? summary.violationCount : undefined,
    flaggedCount: completed ? summary.violationCount : undefined,
    reportPublished: completed,
  }
}

/** UI 页码从 1 起，后端从 0 起；后端有总量字段。 */
export async function fetchTaskList(
  token: string,
  page = 1,
  pageSize = 20,
  _status?: TaskStatus,
): Promise<Paged<TaskItem>> {
  const result = await fetchAnalyzeList(token, Math.max(0, page - 1), Math.min(50, Math.max(1, pageSize)))
  return {
    items: result.items.map(mapSummary),
    total: result.total,
    page,
    pageSize,
  }
}

/**
 * 详情页会同时拉报告、原件和任务状态，三处都要这条记录。
 * 只合并「同一时刻在飞」的请求：首个请求结束后仍按轮询节奏重新拉最新状态。
 */
let taskInFlight: { key: string, promise: Promise<AnalyzeResponse> } | null = null

function requireTask(id: number, token: string): Promise<AnalyzeResponse> {
  const key = `${id}:${token}`
  if (taskInFlight?.key === key) {
    return taskInFlight.promise
  }
  const promise = fetchAnalyzeDetail(id, token).finally(() => {
    if (taskInFlight?.promise === promise) {
      taskInFlight = null
    }
  })
  taskInFlight = { key, promise }
  return promise
}

export async function fetchTaskStatus(id: number, token: string): Promise<TaskItem> {
  const task = await requireTask(id, token)
  return mapSummary({
    id: task.id,
    status: task.status,
    stage: task.stage,
    speakerCount: task.speakers?.length ?? 0,
    violationCount: task.status === 'COMPLETED' ? countViolations(task) : 0,
    errorMessage: task.errorMessage,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  })
}

function countViolations(task: AnalyzeResponse): number {
  const violations = task.qcResult?.violations
  return Array.isArray(violations) ? violations.length : 0
}

/* ---------- 质检结果 -> 句子与匹配项 ---------- */

/** 用违规证据在句子原文里找高亮区间：证据是原文子串时才能点亮 */
function highlightRanges(text: string, evidenceList: string[]): { start: number, end: number }[] {
  const ranges: { start: number, end: number }[] = []
  for (const evidence of evidenceList) {
    if (!evidence) {
      continue
    }
    let start = text.indexOf(evidence)
    while (start >= 0) {
      ranges.push({ start, end: start + evidence.length })
      start = text.indexOf(evidence, start + evidence.length)
    }
  }
  const merged: { start: number, end: number }[] = []
  for (const range of ranges.sort((a, b) => a.start - b.start)) {
    const previous = merged[merged.length - 1]
    if (previous && range.start <= previous.end) {
      previous.end = Math.max(previous.end, range.end)
    }
    else {
      merged.push({ ...range })
    }
  }
  return merged
}

interface ViolationLike {
  code: string
  name: string
  count: number
  evidenceList: string[]
  segments: number[] | null
  status: string | null
  source: string | null
  basis?: string
}

/** violations 与 popupResult.decisions 统一成一种「要留意」条目 */
function flattenFindings(task: AnalyzeResponse): ViolationLike[] {
  const rows: ViolationLike[] = []
  const violations = task.qcResult?.violations
  if (Array.isArray(violations)) {
    for (const violation of violations) {
      rows.push({
        code: violation.code,
        name: violation.name,
        count: violation.count ?? 0,
        evidenceList: violation.evidenceList ?? [],
        segments: violation.segments ?? null,
        status: violation.status,
        source: violation.source,
      })
    }
  }
  const decisions = task.popupResult?.decisions
  if (Array.isArray(decisions)) {
    const knownCodes = new Set(rows.map(row => row.code))
    for (const decision of decisions) {
      // 弹框结论里「违规成立」与违规列表重复；只补充冲突/存疑/未违规与转人工的口径
      const duplicated = decision.status === 'violation' && knownCodes.has(decision.code)
      if (duplicated && !decision.escalate) {
        continue
      }
      rows.push({
        code: decision.code,
        name: decision.ruleName,
        count: 1,
        evidenceList: decision.evidence ?? [],
        segments: null,
        status: decision.status,
        source: '弹框',
        basis: decision.basis || undefined,
      })
    }
  }
  return rows
}

function speakerLabelOf(speakerId: string | number | null | undefined): string {
  return speakerId === null || speakerId === undefined || speakerId === '' ? '未知' : String(speakerId)
}

function resolveMatchedQuotes(
  finding: ViolationLike,
  segments: { speakerId: string, text: string }[],
  ocrText: string,
): { source: 'AUDIO' | 'IMAGE', quotes: MatchQuote[] } {
  if (segments.length > 0) {
    const indices = new Set<number>()
    for (const raw of finding.segments ?? []) {
      if (Number.isInteger(raw) && raw >= 0 && raw < segments.length) {
        indices.add(raw)
      }
    }
    // 部分规则未带 segments 索引时，回退到按证据原文在分段里匹配完整句子
    if (indices.size === 0 && finding.source !== '弹框') {
      const needles = finding.evidenceList.filter(Boolean)
      if (needles.length > 0) {
        segments.forEach((seg, idx) => {
          if (seg.text && needles.some(needle => seg.text.includes(needle))) {
            indices.add(idx)
          }
        })
      }
    }
    const quotes = Array.from(indices)
      .sort((a, b) => a - b)
      .map((idx): MatchQuote => ({
        speaker: speakerLabelOf(segments[idx]?.speakerId),
        text: (segments[idx]?.text ?? '').trim(),
      }))
      .filter(quote => Boolean(quote.text))
    if (quotes.length > 0) {
      return { source: 'AUDIO', quotes }
    }
  }
  const trimmedOcr = ocrText.trim()
  if (segments.length === 0 && trimmedOcr && finding.source !== '弹框') {
    return {
      source: 'IMAGE',
      quotes: [{ speaker: '图片识别文字', text: trimmedOcr }],
    }
  }
  return { source: 'AUDIO', quotes: [] }
}

function buildMatches(task: AnalyzeResponse): MatchItem[] {
  const findings = flattenFindings(task)
  const segments = task.transcriptSegments ?? []
  const ocrText = task.ocrText ?? ''
  return findings.map((finding, index) => {
    const { source, quotes } = resolveMatchedQuotes(finding, segments, ocrText)
    const fallbackContent = finding.evidenceList[0] ?? finding.basis ?? finding.name
    return {
      id: index + 1,
      source,
      speaker: quotes[0]?.speaker ?? '未知',
      content: quotes.length > 0 ? quotes.map(q => q.text).join('\n') : fallbackContent,
      hitTexts: finding.evidenceList,
      quotes: quotes.length > 0 ? quotes : undefined,
      rules: [{
        modelId: 0,
        serialNumber: finding.code,
        violationType: finding.status ?? '',
        violationName: finding.name,
        provisions: [],
      }],
      label: finding.source === '弹框' ? '弹框确认' : undefined,
    }
  })
}

function buildSentences(task: AnalyzeResponse): Sentence[] {
  const findings = flattenFindings(task)
  const mapping = task.speakerMapping ?? {}
  const segments = task.transcriptSegments ?? []
  const roleOf = (speakerId: string): 'AGENT' | 'CUSTOMER' | 'UNKNOWN' => {
    const role = mapping[String(speakerId)]
    return role === 'agent' ? 'AGENT' : role === 'customer' ? 'CUSTOMER' : 'UNKNOWN'
  }

  if (segments.length === 0) {
    // 纯图片任务没有分段：OCR 全文作为单句展示，说话人取提交时选择的口径
    const ocrText = (task.ocrText ?? '').trim()
    if (!ocrText) {
      return []
    }
    const highlights = findings.flatMap(finding => highlightRanges(ocrText, finding.evidenceList))
    return [{
      id: 1,
      sequence: 1,
      sourceAssetId: null,
      speakerId: null,
      sourceKind: 'IMAGE',
      role: task.speaker === 'customer' ? 'CUSTOMER' : 'AGENT',
      startMs: 0,
      endMs: 0,
      text: ocrText,
      speechSpeed: null,
      highlights: highlights.map(range => ({ sentenceId: 1, ...range })),
      ruleVersionIds: [],
      hitTexts: [],
      rules: [],
      notes: [],
    }]
  }

  return segments.map((segment, index) => {
    const id = index + 1
    const text = segment.text ?? ''
    // 只在「命中分段」里找高亮；弹框类没有分段索引则不参与句子高亮
    const segmentFindings = findings.filter(finding => finding.segments?.includes(index))
    const ranges = segmentFindings.flatMap(finding => highlightRanges(text, finding.evidenceList))
    const notes = segmentFindings.map(finding => finding.name)
    return {
      id,
      sequence: id,
      sourceAssetId: null,
      sourceKind: 'AUDIO',
      speakerId: /^\d+$/.test(segment.speakerId) ? Number(segment.speakerId) : null,
      speaker: segment.speakerId,
      role: roleOf(segment.speakerId),
      startMs: 0,
      endMs: 0,
      text,
      speechSpeed: null,
      highlights: ranges.map(range => ({ sentenceId: id, ...range })),
      ruleVersionIds: [],
      hitTexts: [],
      rules: [],
      notes,
    }
  })
}

/** PDF 报告编号：DT-yyyyMMdd-序号，与导出文件名口径一致 */
function reportNoOf(task: AnalyzeResponse): string {
  const day = (task.createdAt ?? '').slice(0, 10).replaceAll('-', '')
  return `DT-${day || 'unknown'}-${task.id}`
}

export async function fetchReport(id: number, token: string, _version?: number): Promise<ReportDetail> {
  const task = await requireTask(id, token)
  const completed = task.status === 'COMPLETED'
  const published = completed && task.qcResult !== null && task.qcResult !== undefined
  const sentences = buildSentences(task)
  const matches = buildMatches(task)
  const violationCount = matches.length
  const reportStatus = published ? 'PUBLISHED' : task.status === 'FAILED' ? 'FAILED' : 'ANALYZING'
  const speakerMapping = Object.entries(task.speakerMapping ?? {}).map(([speakerId, role]): SpeakerRole => ({
    speakerId: Number(speakerId),
    role: role === 'agent' ? 'AGENT' : role === 'customer' ? 'CUSTOMER' : 'UNKNOWN',
  }))
  return {
    id: task.id,
    taskId: String(task.id),
    reportNo: reportNoOf(task),
    taskStatus: mapStatus(task.status),
    durationSec: null,
    createdAt: task.createdAt ?? '',
    reportVersionId: published ? 1 : null,
    reportVersion: published ? 1 : null,
    status: reportStatus,
    latestStatus: reportStatus,
    mappingRevision: 0,
    speakerMapping,
    rolesConfirmed: !task.needsSpeakerMapping,
    sentenceCount: sentences.length,
    flaggedCount: violationCount,
    violationCount,
    riskScore: null,
    complianceScore: null,
    threshold: null,
    riskFlagged: false,
    publishedAt: published ? task.updatedAt : null,
    audioAvailable: true,
    notes: [],
    sentences,
    violations: [],
    matches,
    needsSpeakerMapping: Boolean(task.needsSpeakerMapping),
    speakers: task.speakers ?? [],
  }
}

/* ---------- 原件（media 接口给出 OSS 短链） ---------- */

export async function fetchAssets(taskId: number, token: string): Promise<AssetItem[]> {
  const media = await fetchAnalyzeMedia(taskId, token)
  if (!Array.isArray(media)) {
    return []
  }
  return media.map((item, index) => {
    const extension = item.originalName?.split('.').pop()?.toLowerCase() ?? ''
    return {
      assetId: item.id,
      kind: item.kind,
      sequence: index + 1,
      filename: item.originalName || '',
      mediaFormat: extension || null,
      sizeBytes: item.size ?? null,
      ocrStatus: '',
      purged: false,
      url: item.url ?? null,
      urlExpiresAt: null,
    }
  })
}

/* ---------- 导出（report-token 短链） ---------- */

/** 下载地址是相对路径（/api/client/qc/report/...），拼上基址才是完整地址 */
export function absoluteReportUrl(path: string): string {
  return `${BASE_URL}${path.startsWith('/') ? path : `/${path}`}`
}

/**
 * 导出记录的 PDF 字节：先领 download 短链（首次扣积分），再拉流。
 * H5 直接 fetch；小程序先 downloadFile 到临时文件再回读。
 */
export async function fetchExportPdfBytes(id: number, token: string): Promise<Uint8Array> {
  const report = await createReportToken(id, 'download', token)
  const url = absoluteReportUrl(report.downloadUrl)
  if (typeof document !== 'undefined' && typeof fetch === 'function') {
    let res: Response
    try {
      res = await fetch(url, { credentials: 'omit' })
    }
    catch {
      throw new ApiError(0, '导出下载失败，请检查网络后重试')
    }
    if (res.headers.get('content-type')?.includes('json')) {
      unwrapEnvelope(await res.json(), res.status, token)
      throw new ApiError(500, '导出接口未返回 PDF 文件')
    }
    if (!res.ok) {
      throw new ApiError(res.status, '导出下载失败，请重试')
    }
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (!startsWithPdf(bytes)) {
      throw new ApiError(500, '导出接口未返回 PDF 文件')
    }
    return bytes
  }
  const bytes = await readFileBytes(await downloadToTemp(url))
  if (startsWithPdf(bytes)) {
    return bytes
  }
  let body: unknown
  try {
    const text = decodeURIComponent(Array.from(bytes, byte => `%${byte.toString(16).padStart(2, '0')}`).join(''))
    body = JSON.parse(text)
  }
  catch {
    throw new ApiError(500, '导出接口未返回 PDF 文件')
  }
  unwrapEnvelope(body, 200, token)
  throw new ApiError(500, '导出接口未返回 PDF 文件')
}

function startsWithPdf(bytes: Uint8Array): boolean {
  return String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-'
}

function fileSystem() {
  return (uni as unknown as {
    getFileSystemManager?: () => {
      readFile: (options: {
        filePath: string
        success: (res: { data: ArrayBuffer }) => void
        fail: () => void
      }) => void
    }
  }).getFileSystemManager?.()
}

function readFileBytes(filePath: string): Promise<Uint8Array> {
  const fs = fileSystem()
  if (!fs?.readFile) {
    return Promise.reject(new ApiError(501, '当前平台暂不支持读取文件'))
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    fs.readFile({
      filePath,
      success: res => resolve(new Uint8Array(res.data)),
      fail: () => reject(new ApiError(500, '读取文件失败，请重试')),
    })
  })
}

function downloadToTemp(url: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    uni.downloadFile({
      url,
      success: (res) => {
        if (res.statusCode >= 400) {
          reject(new ApiError(res.statusCode, '下载失败，请重试'))
          return
        }
        resolve(res.tempFilePath)
      },
      fail: () => reject(new ApiError(0, '网络异常，请稍后重试')),
    })
  })
}

/** 原件字节：media 接口给出的 OSS 短链，按地址直接取。 */
export async function fetchOriginalBytes(url: string, _token: string): Promise<Uint8Array> {
  if (typeof document !== 'undefined' && typeof fetch === 'function') {
    let res: Response
    try {
      res = await fetch(url, { credentials: 'omit' })
    }
    catch {
      throw new ApiError(0, '原件下载失败，请检查网络或存储跨域配置')
    }
    if (!res.ok) {
      throw new ApiError(res.status, '原件下载失败，请重试')
    }
    return new Uint8Array(await res.arrayBuffer())
  }
  return readFileBytes(await downloadToTemp(url))
}

/** 小程序下载成功不代表拿到了 PDF：HTTP 200 也可能是错误信封 JSON。 */
export async function validateDownloadedPdf(filePath: string, statusCode: number, token: string): Promise<void> {
  if (statusCode >= 400) {
    unwrapEnvelope(null, statusCode, token)
  }
  const data = await new Promise<ArrayBuffer>((resolve, reject) => {
    const fs = (uni as unknown as {
      getFileSystemManager?: () => {
        readFile: (options: {
          filePath: string
          success: (res: { data: ArrayBuffer }) => void
          fail: () => void
        }) => void
      }
    }).getFileSystemManager?.()
    if (!fs?.readFile) {
      reject(new ApiError(501, '当前平台暂不支持读取导出文件'))
      return
    }
    fs.readFile({ filePath, success: res => resolve(res.data), fail: () => reject(new ApiError(500, '读取 PDF 失败，请重试')) })
  })
  const bytes = new Uint8Array(data)
  if (String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-') {
    return
  }
  let body: unknown
  try {
    const text = decodeURIComponent(Array.from(bytes, byte => `%${byte.toString(16).padStart(2, '0')}`).join(''))
    body = JSON.parse(text)
  }
  catch {
    throw new ApiError(500, '导出接口未返回 PDF 文件')
  }
  unwrapEnvelope(body, statusCode, token)
  throw new ApiError(500, '导出接口未返回 PDF 文件')
}

/* ---------- 删除 / 抹除（新后端未提供） ---------- */

/** 服务端是否支持自助删除/全部抹除；未开放时前端隐藏入口，避免点击后再报 501 */
export const DELETION_SUPPORTED = false

export function deleteRecording(_id: number, _token: string): Promise<{ deletionJobId: number, status: string }> {
  return Promise.reject(new ApiError(501, '当前服务暂不支持删除记录'))
}

export function fetchDeletion(_deletionJobId: number, _token: string): Promise<DeletionStatus> {
  return Promise.reject(new ApiError(501, '当前服务暂不支持查询清理状态'))
}

export function eraseAll(_token: string): Promise<DeletionStatus> {
  return Promise.reject(new ApiError(501, '当前服务暂不支持全部抹除'))
}
