/**
 * 质检积分估算：口径与后端 POST /api/client/qc/analyze 完全一致。
 *
 *   录音分钟数 = ceil(durationSeconds / 60)
 *   录音费用   = max(qcMinCharge, 录音分钟数 × qcCostPerMinute)
 *   图片费用   = 图片张数 × ocrCostPerImage
 *   总费用     = 录音费用 + 图片费用
 */
import type { PointsSummary } from '@/types/api'
import type { ChosenFile } from '@/utils/choose'
import { isImage } from '@/utils/choose'

export interface QcCostEstimate {
  /** 本次预计消耗总积分（audioDurationUnknown 为 true 时为已知最低消耗） */
  totalCost: number
  /** 录音部分预计消耗积分 */
  audioCost: number
  /** 录音计费分钟数（无录音或时长未知时为 null） */
  audioMinutes: number | null
  /** 是否有录音文件 */
  hasAudio: boolean
  /** 有录音且按分钟计费，但本地未读出时长（费用需以服务端实际时长为准） */
  audioDurationUnknown: boolean
  /** 录音每分钟积分 */
  qcCostPerMinute: number
  /** 录音最低扣费 */
  qcMinCharge: number
  /** 图片张数 */
  imageCount: number
  /** 图片部分消耗积分 */
  imageCost: number
  /** 图片每张积分 */
  ocrCostPerImage: number
  /** 当前可用积分余额 */
  balance: number
  /** 每日签到奖励积分 */
  checkinReward: number
  /** 当前用户首次录音质检是否免录音时长费 */
  firstAudioFree: boolean
  /** 明确积分不足（已知所需积分大于余额） */
  insufficient: boolean
  /** 费用拆解明细文案（用于确认弹层展示） */
  breakdown: string[]
}

export function estimateQcCost(
  files: ChosenFile[],
  points: PointsSummary,
): QcCostEstimate {
  const audio = files.find(file => !isImage(file)) ?? null
  const imageCount = files.filter(isImage).length
  const qcCostPerMinute = Math.max(0, points.qcCostPerMinute ?? 0)
  const qcMinCharge = Math.max(0, points.qcMinCharge ?? 0)
  const ocrCostPerImage = Math.max(0, points.ocrCostPerImage ?? 0)
  const balance = Math.max(0, points.balance ?? 0)
  const checkinReward = Math.max(0, points.checkinReward ?? 0)
  const firstAudioFree = Boolean(points.firstAudioFree)

  let audioCost = 0
  let audioMinutes: number | null = null
  let audioDurationUnknown = false

  if (audio) {
    const hasDuration = typeof audio.durationMs === 'number' && Number.isFinite(audio.durationMs) && audio.durationMs > 0
    if (hasDuration) {
      const durationSec = Math.ceil((audio.durationMs as number) / 1000)
      audioMinutes = Math.ceil(durationSec / 60)
    }
    if (firstAudioFree) {
      // 首次录音质检免录音时长费；图片识别费用仍按张数计算
      audioCost = 0
      audioDurationUnknown = false
    }
    else if (hasDuration) {
      audioCost = Math.max(qcMinCharge, (audioMinutes as number) * qcCostPerMinute)
    }
    else if (qcCostPerMinute > 0) {
      // 本地读不出录音时长时，无法精确算出按分钟计费的费用；下限取最低扣费
      audioDurationUnknown = true
      audioCost = qcMinCharge
    }
    else {
      audioCost = qcMinCharge
    }
  }

  const imageCost = imageCount * ocrCostPerImage
  const totalCost = audioCost + imageCost
  const insufficient = totalCost > 0 && balance < totalCost

  const breakdown: string[] = []
  if (audio) {
    if (audioDurationUnknown) {
      const minNote = qcMinCharge > 0 ? `，最低 ${qcMinCharge} 积分` : ''
      breakdown.push(`录音按实际时长计费（${qcCostPerMinute} 积分/分钟${minNote}）`)
    }
    else if (audioMinutes !== null) {
      breakdown.push(audioCost === 0
        ? `录音 ${audioMinutes} 分钟：0 积分`
        : `录音 ${audioMinutes} 分钟：${audioCost} 积分`)
    }
    else {
      breakdown.push(audioCost === 0
        ? '录音 1 个：0 积分'
        : `录音 1 个：${audioCost} 积分`)
    }
  }
  if (imageCount > 0) {
    breakdown.push(imageCost === 0
      ? `图片 ${imageCount} 张：0 积分`
      : `图片 ${imageCount} 张 × ${ocrCostPerImage} = ${imageCost} 积分`)
  }

  return {
    totalCost,
    audioCost,
    audioMinutes,
    hasAudio: Boolean(audio),
    audioDurationUnknown,
    qcCostPerMinute,
    qcMinCharge,
    imageCount,
    imageCost,
    ocrCostPerImage,
    balance,
    checkinReward,
    firstAudioFree,
    insufficient,
    breakdown,
  }
}
