/**
 * 任务状态（新后端 qc_status：PENDING/TRANSCRIBING/WAITING_SPEAKER/COMPLETED/FAILED，
 * 映射到前端展示口径；删除类状态本后端不提供，保留给列表过滤兼容）。
 */
export type TaskStatus
  = | 'QUEUED'
    | 'TRANSCRIBING'
    | 'WAITING_SPEAKER'
    | 'COMPLETED'
    | 'FAILED'
    | 'INVALID'
    | 'DELETING'
    | 'DELETED'

const TERMINAL: TaskStatus[] = ['COMPLETED', 'FAILED', 'INVALID', 'DELETED']

/** 仍在处理中：卡片显示「处理中」，进度页继续轮询 */
export function isRunning(status: TaskStatus): boolean {
  return !TERMINAL.includes(status) && status !== 'DELETING'
}

/**
 * 等待确认说话人是「需要用户动手」的暂停点：不再轮询空转，
 * 详情页展示说话人确认卡；确认后任务继续，轮询重启。
 */
export function needsPolling(status: TaskStatus): boolean {
  if (status === 'WAITING_SPEAKER') {
    return false
  }
  return isRunning(status)
}

export function isFailed(status: TaskStatus): boolean {
  return status === 'FAILED' || status === 'INVALID'
}

/** 面向用户的状态文案（不暴露内部术语） */
export function statusLabel(status: TaskStatus): string {
  switch (status) {
    case 'QUEUED':
      return '识别中'
    case 'TRANSCRIBING':
      return '正在转写'
    case 'WAITING_SPEAKER':
      return '等待确认说话人'
    case 'COMPLETED':
      return '已完成'
    case 'FAILED':
      return '处理失败'
    case 'INVALID':
      return '没有可用语音'
    case 'DELETING':
      return '正在删除'
    case 'DELETED':
      return '已删除'
    default:
      return '处理中'
  }
}
