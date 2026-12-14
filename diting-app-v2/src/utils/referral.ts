/**
 * 邀请归因：分享路径带邀请码（`?invite=CODE`），接收方进入时先落本地，
 * 注册时作为 `inviteCode` 提交给后端，注册成功即清除。
 */
const INVITE_CODE_KEY = 'diting_invite_code'

function normalize(value: unknown): string | null {
  const raw = Array.isArray(value) ? value[0] : value
  const code = typeof raw === 'string' ? raw.trim() : ''
  return /^[a-z0-9]{4,16}$/i.test(code) ? code : null
}

function readStorage(): unknown {
  try {
    return typeof uni?.getStorageSync === 'function' ? uni.getStorageSync(INVITE_CODE_KEY) : ''
  }
  catch {
    return ''
  }
}

/** 分享进入时调用：收到合法邀请码才覆盖，脏参数不影响已有归因 */
export function captureParentUserId(query?: Record<string, unknown> | null) {
  const code = normalize(query?.invite)
  if (!code) {
    return
  }
  try {
    uni.setStorageSync(INVITE_CODE_KEY, code)
  }
  catch {
    // 存储不可用时放弃归因，不阻断进入
  }
}

export function getInviteCode(): string | null {
  const code = normalize(readStorage())
  return code || null
}

export function clearInviteCode() {
  try {
    if (typeof uni?.removeStorageSync === 'function') {
      uni.removeStorageSync(INVITE_CODE_KEY)
    }
  }
  catch {
    // 清除失败最多下次再带上，不阻断注册
  }
}

/** 给分享路径追加邀请码；没有邀请码时原样返回 */
export function sharePath(path: string, inviteCode?: string | null): string {
  const code = inviteCode || ''
  if (!code) {
    return path
  }
  return `${path}${path.includes('?') ? '&' : '?'}invite=${code}`
}
