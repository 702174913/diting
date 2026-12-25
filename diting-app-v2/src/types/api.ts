import type { TaskStatus } from '@/utils/taskStatus'

/** 新后端 UserResponse（/api/client/user/me、登录响应里的 user） */
export interface UserResponse {
  id: number
  username: string
  nickname: string
  phone: string | null
  email: string | null
  role: 'USER' | 'ADMIN'
  status: 'ACTIVE' | 'DISABLED'
  pointsBalance: number
  inviteCode: string
  /** 是否已绑定手机号 / 是否仍需要完成微信手机号授权 */
  phoneBound?: boolean
  needPhoneAuth?: boolean
  /** 是否已开启积分到期订阅提醒 */
  expirySubscribeEnabled?: boolean
  createdAt: string
  updatedAt: string
}

/** 登录响应 data：token + 用户 */
export interface LoginData {
  token: string
  tokenType: string
  expiresIn: number
  user: UserResponse
}

export interface UserInfo {
  id: number
  username: string
  nickname: string
  phone?: string
  email?: string
  hasPassword: boolean
  hasWechat: boolean
  /** 新后端字段：积分余额与邀请码（/api/client/user/me） */
  pointsBalance?: number
  inviteCode?: string
  phoneBound?: boolean
  needPhoneAuth?: boolean
  expirySubscribeEnabled?: boolean
}

export interface LoginResult {
  token: string
  userInfo: UserInfo
  isNewUser: boolean
}

export type { TaskStatus } from '@/utils/taskStatus'

export interface TaskItem {
  id: number
  taskId: string
  status: TaskStatus
  durationSec: number
  createdAt: string
  /** 命中规则的句子数（「找到 N 处要留意的话」），未完成时为空 */
  flaggedCount?: number
  /** 转写出的句子总数（「听完的句子」） */
  sentenceCount?: number
  /** 最新已发布版本的违规总数，包含通话级缺失项 */
  violationCount?: number
  /** 没有已发布版本时，零计数不能解释为没有违规 */
  reportPublished?: boolean
}

export interface LegalProvision {
  id: number
  name: string
  which: string
  content: string
}

export interface HitRule {
  modelId: number
  serialNumber: string
  violationType: string
  violationName: string
  provisions: LegalProvision[]
}

export interface MatchQuote {
  speaker: string
  text: string
}

/** 问题清单里的匹配项：来自质检结果的违规/证据 */
export interface MatchItem {
  id: number
  source: 'AUDIO' | 'IMAGE'
  speaker: string
  content: string
  hitTexts: string[]
  rules: HitRule[]
  /** 命中的完整对话语句列表（支持一条规则命中多句对话） */
  quotes?: MatchQuote[]
  /** 顶部标签覆盖：弹框类结论不标「说话人 N」，用它说明来源 */
  label?: string
}

/** 高亮区间：原文 UTF-16、左闭右开，直接可 slice */
export interface SentenceRange {
  sentenceId: number | null
  start: number
  end: number
}

export interface Sentence {
  id: number
  sequence: number
  /** OCR 句子对应的图片资产 ID；音频句子为 null */
  sourceAssetId: number | null
  speakerId: number | null
  /** client 接口保留原始 speaker；OCR 不强行对应某张原图。 */
  speaker?: string
  sourceKind?: 'AUDIO' | 'IMAGE'
  hasTiming?: boolean
  modelIds?: number[]
  hitTexts?: string[]
  /** 命中规则的明细（含法条条款）；model_ids 只用于兼容历史数据 */
  rules?: HitRule[]
  /** 历史报告的业务角色；新任务不推断身份，界面直接展示 SpeakerId */
  role: 'AGENT' | 'CUSTOMER' | 'UNKNOWN' | null
  startMs: number
  endMs: number
  text: string
  speechSpeed: number | null
  /** 命中高亮（来自质检结果证据，不是缓存的 highlight 字符串） */
  highlights: SentenceRange[]
  ruleVersionIds: number[]
  /** 说明：为什么这几句要留意（没有命中时为空数组） */
  notes: string[]
}

/** 一条命中/缺失证据：引用规则版本，带原文高亮 */
export interface Violation {
  id: number
  ruleVersionId: number
  ruleName: string | null
  matchType: 'hit' | 'require' | 'must-have' | null
  scope: string | null
  sentenceId: number | null
  triggerSentenceId: number | null
  evidenceSentenceIds: number[]
  ranges: SentenceRange[]
  deduct: number | null
  note: string
}

export interface SpeakerRole {
  speakerId: number
  role: 'AGENT' | 'CUSTOMER' | 'UNKNOWN'
}

export interface ReportDetail {
  id: number
  taskId: string
  reportNo: string
  taskStatus: string
  durationSec: number | null
  createdAt: string
  /** 当前展示的报告版本（历史版本可读，最新一次重算失败时与 latestStatus 不同） */
  reportVersionId: number | null
  reportVersion: number | null
  status: 'ANALYZING' | 'PUBLISHED' | 'FAILED' | null
  latestStatus: 'ANALYZING' | 'PUBLISHED' | 'FAILED' | null
  mappingRevision: number
  speakerMapping: SpeakerRole[]
  rolesConfirmed: boolean
  sentenceCount: number
  /** 命中句数（按句子去重） */
  flaggedCount: number
  /** 违规定义数（含通话级缺失，因此可能大于命中句数） */
  violationCount: number
  /** 未发布时为空，不伪造 0 */
  riskScore: number | null
  complianceScore: number | null
  threshold: number | null
  riskFlagged: boolean
  publishedAt: string | null
  /** 原件是否仍在保留期（false 表示文本仍可读但录音已不可用） */
  audioAvailable: boolean
  notes: string[]
  sentences: Sentence[]
  violations: Violation[]
  /** 问题 tab 直接展示的匹配项 */
  matches: MatchItem[]
  /** 等待确认说话人：detail 下发说话人样例，用户确认后才能开始质检 */
  needsSpeakerMapping?: boolean
  /** 说话人样例：speakerId / sampleText / segmentCount */
  speakers?: SpeakerSample[]
}

/** 等待确认说话人时下发的说话人样例（AnalyzeResponse.speakers） */
export interface SpeakerSample {
  speakerId: string
  sampleText: string
  summary: string
  segmentCount: number
}

export interface UploadSign {
  uploadId: number
  objectKey: string
  uploadUrl: string
  /** multipart 固定为 POST */
  method: string
  headers: Record<string, string>
  expiresAt: string
  cleanupAfter: string
}

export interface UploadComplete {
  uploadId: number
  status: 'SIGNED' | 'VERIFIED' | 'CONSUMED'
  sizeBytes: number | null
  durationMs: number | null
  mediaFormat: string | null
  filename: string
  contentHash: string | null
}

/** 分页信封（与后端 PageResult 一致） */
export interface Paged<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
}

/** 清理作业状态：只含状态与计数，不含原文或对象 key */
export interface DeletionStatus {
  deletionJobId: number
  targetType: 'TASK' | 'ERASE'
  status: 'QUEUED' | 'RUNNING' | 'RETRY_WAIT' | 'COMPLETED' | 'FAILED'
  attemptCount: number
  pendingObjects: number
  createdAt: string | null
  finishedAt: string | null
}

/** 任务资产（/api/client/qc/analyze/{id}/media）：音频与图片，url 为 OSS 临时签名地址 */
export interface AssetItem {
  assetId: number
  kind: 'AUDIO' | 'IMAGE'
  sequence: number
  filename: string
  mediaFormat: string | null
  sizeBytes: number | null
  ocrStatus: string
  purged: boolean
  url: string | null
  urlExpiresAt: string | null
}

/** 积分概览（GET /api/client/points） */
export interface PointsSummary {
  balance: number
  checkedInToday: boolean
  checkinReward: number
  qcCostPerMinute: number
  qcMinCharge: number
  ocrCostPerImage: number
  pdfDownloadCost: number
  expiringSoonPoints: number
  nextExpiryAt: string | null
  /** 当前连续签到天数 */
  streakDays?: number
  /** 连续签到每满 7 天的额外奖励积分 */
  nextStreakReward?: number
  /** 今日连续签到奖励是否已领取 */
  streakRewardClaimed?: boolean
  /** 当前用户首次录音质检是否仍免录音时长费 */
  firstAudioFree?: boolean
  /** 首次完成质检奖励积分 */
  firstQcReward?: number
  firstQcRewardClaimed?: boolean
  /** 手机号授权注册奖励积分 */
  phoneRegisterReward?: number
  phoneRegisterRewardClaimed?: boolean
  /** 积分到期订阅消息模板 ID；为空表示未配置 */
  expirySubscribeTemplateId?: string | null
}

/** 积分明细（GET /api/client/points/transactions） */
export interface PointTransaction {
  id: number
  type: string
  points: number
  relatedJobId: number | null
  remark: string
  createdAt: string
  expiresAt: string | null
}

/** 邀请概览（GET /api/client/invite） */
export interface InviteSummary {
  inviteCode: string
  /** 小程序页面路径 */
  invitePath: string
  /** 旧 H5 复制链接路径 */
  h5InvitePath?: string
  miniProgramPath?: string
  inviteCount: number
  todayRewardCount: number
  rewardPerInvite: number
  totalReward: number
  dailyLimit: number
  dailyPointLimit?: number
  todayRewardPoints?: number
  todayRewardRemaining?: number
  monthlyPointLimit?: number
  monthlyRewardPoints?: number
  monthlyRewardRemaining?: number
  monthlyValidCountLimit?: number
  monthlyValidCount?: number
  invitees: { userId: number, username: string, nickname: string, registeredAt: string }[]
}

/** 弹框题目（GET /api/client/qc/analyze/popup-questions） */
export interface PopupQuestionResponse {
  id: string
  seq: number
  question: string
  options: { key: string, label: string, value: string }[]
  relatedCodes: string[]
}

/** 弹框结论（AnalyzeResponse.popupResult.decisions） */
export interface PopupDecision {
  code: string
  ruleName: string
  status: 'violation' | 'no_violation' | 'conflict' | 'suspect_miss'
  statusCn: string
  confidence: number
  basis: string
  evidence: string[]
  sources: string[]
  /** 后端返回的自然语言来源文案（原始 popupId / popupAnswer 保留用于计算） */
  sourceText?: string | null
  escalate: boolean
  escalateNote: string | null
  popupId: string
  popupQuestion: string
  popupAnswer: string
  factKind: string | null
}

/** 报告短链（POST /api/client/qc/analyze/{id}/report-token） */
export interface ReportDownloadResponse {
  fileName: string
  viewUrl: string
  downloadUrl: string
}

/** 上传响应（/api/client/upload/audio 与 /upload/images） */
export interface UploadResponse {
  id: number
  kind: 'AUDIO' | 'IMAGE'
  originalName: string
  objectKey: string
  url: string
  size: number
  contentType: string
  durationSeconds: number | null
  createdAt: string
  expiresAt: string
}

/** 我的质检记录列表项（GET /api/client/qc/analyze） */
export interface QcAnalysisSummaryResponse {
  id: number
  status: 'PENDING' | 'TRANSCRIBING' | 'WAITING_SPEAKER' | 'COMPLETED' | 'FAILED'
  stage: string
  speakerCount: number
  violationCount: number
  errorMessage: string | null
  createdAt: string
  updatedAt: string
}

/** 任务媒体（GET /api/client/qc/analyze/{id}/media） */
export interface QcMediaResponse {
  id: number
  kind: 'AUDIO' | 'IMAGE'
  originalName: string
  url: string
  contentType: string
  size: number
}

/** 质检结果里的单条违规（QcViolation） */
export interface QcViolation {
  code: string
  name: string
  count: number
  layer: string
  evidence: string
  score: number
  primary: boolean
  segments: number[] | null
  evidenceList: string[]
  status: 'violation' | 'no_violation' | 'conflict' | 'suspect_miss' | null
  source: string | null
  confidence: number | null
  sourceText?: string | null
  popupId: string | null
  popupAnswer: string | null
  popupBasis: string | null
  escalate: boolean | null
  escalateNote: string | null
}

/** 质检结果（任务详情 qcResult 与整通质检返回） */
export interface QcSessionResult {
  violations: QcViolation[]
  allHits: QcHit[]
  counts: Record<string, number>
  segments: number
}

/** 单句命中（/api/client/qc/check） */
export interface QcHit {
  code: string
  name: string
  layer: string
  evidence: string
  score: number
  primary: boolean
  primaryOf: string | null
  segmentIndex: number
}

/** 任务详情（GET /api/client/qc/analyze/{id}） */
export interface AnalyzeResponse {
  id: number
  status: 'PENDING' | 'TRANSCRIBING' | 'WAITING_SPEAKER' | 'COMPLETED' | 'FAILED'
  stage: string
  speaker: 'agent' | 'customer'
  transcript: string
  ocrText: string
  speakers: SpeakerSample[]
  transcriptSegments: { speakerId: string, text: string }[]
  needsSpeakerMapping: boolean
  speakerMapping: Record<string, 'agent' | 'customer'> | null
  qcResult: QcSessionResult | null
  popupAnswers: Record<string, string> | null
  popupResult: { answers: Record<string, string>, decisions: PopupDecision[], violationCount: number, escalateCount: number } | null
  errorMessage: string | null
  createdAt: string
  updatedAt: string
}
