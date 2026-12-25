import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { LoginResult, UserInfo } from '@/types/api'
import { bindWechatPhone as bindWechatPhoneRequest, fetchUserInfo, loginByWechat } from '@/api/auth'
import { ApiError, onPhoneAuthRequired, onUnauthorized } from '@/api/request'
import { clearToken, getToken, setToken } from '@/utils/authToken'
import { redirectAfterUnauthorized } from '@/utils/h5Auth'
import { isJwtExpired } from '@/utils/jwt'
import { IS_H5 } from '@/utils/platform'
import { clearInviteCode, getInviteCode } from '@/utils/referral'

export const useUserStore = defineStore('user', () => {
  const token = ref<string>(getToken())
  const userInfo = ref<UserInfo | null>(null)
  const phoneAuthDismissed = ref(false)
  const needsPhoneAuth = computed(() => !IS_H5 && Boolean(userInfo.value?.needPhoneAuth))
  const shouldAutoPromptPhoneAuth = computed(() => needsPhoneAuth.value && !phoneAuthDismissed.value)
  let routingToPhoneAuth = false
  let routingResetTimer: ReturnType<typeof setTimeout> | null = null
  let ensureLoginTask: Promise<boolean> | null = null

  function currentRoute(): string {
    try {
      if (typeof getCurrentPages === 'function') {
        return getCurrentPages().slice(-1)[0]?.route ?? ''
      }
    }
    catch {
      // 非页面运行时（如单测）拿不到页栈
    }
    return ''
  }

  function releasePhoneAuthRouteLock() {
    routingToPhoneAuth = false
    if (routingResetTimer !== null) {
      if (typeof clearTimeout === 'function') {
        clearTimeout(routingResetTimer)
      }
      routingResetTimer = null
    }
  }

  function dismissPhoneAuth() {
    phoneAuthDismissed.value = true
  }

  /** 未完成手机号授权时统一引导到手机号授权页（含防重入与 H5 跳过保护） */
  function routeToPhoneAuth(options?: { force?: boolean }) {
    if (IS_H5) {
      return
    }
    if (options?.force) {
      phoneAuthDismissed.value = false
    }
    else if (phoneAuthDismissed.value) {
      return
    }
    if (routingToPhoneAuth || currentRoute() === 'pages/phone-auth/index') {
      return
    }
    routingToPhoneAuth = true
    if (typeof setTimeout === 'function') {
      // 兜底：部分测试桩或异常环境不触发 navigateTo.complete
      routingResetTimer = setTimeout(releasePhoneAuthRouteLock, 1200)
    }
    try {
      uni.navigateTo({
        url: '/pages/phone-auth/index',
        complete: releasePhoneAuthRouteLock,
      })
    }
    catch {
      releasePhoneAuthRouteLock()
    }
  }

  function setLogin(value: string, info?: UserInfo) {
    const tokenChanged = token.value !== value
    token.value = value
    setToken(value)
    userInfo.value = info ?? userInfo.value
    if (tokenChanged || info?.needPhoneAuth === false) {
      phoneAuthDismissed.value = false
    }
  }

  function clear() {
    token.value = ''
    userInfo.value = null
    phoneAuthDismissed.value = false
    clearToken()
  }

  // 请求层遇到 401 会清掉本地登录态并回调这里，页面据此引导重新登录
  onUnauthorized(() => {
    token.value = ''
    userInfo.value = null
    phoneAuthDismissed.value = false
    redirectAfterUnauthorized()
  })

  // 请求层遇到 403 PHONE_AUTH_REQUIRED 时引导微信手机号授权
  if (typeof onPhoneAuthRequired === 'function') {
    onPhoneAuthRequired(routeToPhoneAuth)
  }

  /** 拉取并缓存用户信息，供各页面复用，避免重复请求 */
  async function loadUserInfo() {
    const reqToken = token.value
    if (!reqToken) {
      return
    }
    const info = await fetchUserInfo(reqToken)
    if (token.value === reqToken) {
      userInfo.value = info
      if (info.needPhoneAuth === false) {
        phoneAuthDismissed.value = false
      }
    }
  }

  /** 取 wx.login 的临时登录凭证；用户取消或平台不支持时给出可恢复提示 */
  function getWechatLoginCode(): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      if (typeof uni?.login !== 'function') {
        reject(new ApiError(400, '当前环境不支持微信登录'))
        return
      }
      uni.login({
        provider: 'weixin',
        success: res => (res.code ? resolve(res.code) : reject(new ApiError(400, '未取得微信登录凭证，请重试'))),
        fail: () => reject(new ApiError(400, '微信授权失败，请重试')),
      })
    })
  }

  /**
   * 微信小程序登录：wx.login 取 code → POST /api/client/auth/wechat-login。
   * 首次登录由服务端自动建号；有邀请码时随请求提交（无效时后端不消耗 code，可修正后重试）。
   * 仅成功后才清除本地邀请归因，失败时保留邀请码供用户修改重试。
   */
  async function loginWithWechat(inviteCode?: string, phoneCode?: string): Promise<LoginResult> {
    const code = await getWechatLoginCode()
    const invite = (inviteCode ?? getInviteCode() ?? '').trim()
    const result = await loginByWechat(code, invite || undefined, phoneCode?.trim() || undefined)
    setLogin(result.token, result.userInfo)
    clearInviteCode()
    return result
  }

  /** 已登录微信用户完成手机号授权绑定；首次绑定后端发放 +50 注册奖励 */
  async function bindPhone(phoneCode: string): Promise<UserInfo> {
    const reqToken = token.value
    if (!reqToken || isJwtExpired(reqToken)) {
      throw new ApiError(401, '登录已过期，请重新进入')
    }
    const code = phoneCode.trim()
    if (!code) {
      throw new ApiError(400, '未获取到手机号授权凭证，请重试')
    }
    const info = await bindWechatPhoneRequest(code, reqToken)
    if (token.value === reqToken) {
      userInfo.value = info
      if (info.needPhoneAuth === false) {
        phoneAuthDismissed.value = false
      }
    }
    return info
  }

  /**
   * 无有效登录态时静默微信登录（自动带本地邀请码），失败不跳登录页，由调用方提示重试。
   * H5 登录统一由 requireH5Login 跳转账号密码登录页，这里不处理。
   */
  function ensureLogin(): Promise<boolean> {
    if (token.value && !isJwtExpired(token.value)) {
      return Promise.resolve(true)
    }
    if (ensureLoginTask) {
      return ensureLoginTask
    }
    if (token.value) {
      token.value = ''
      userInfo.value = null
      phoneAuthDismissed.value = false
      clearToken()
    }
    // #ifndef H5
    const task = (async () => {
      try {
        await loginWithWechat()
        return true
      }
      catch (error) {
        // 本地归因的邀请码失效时清掉并重试一次，避免静默登录被脏邀请码卡死
        if (getInviteCode() && error instanceof ApiError && error.code === 400 && /邀请码/.test(error.message)) {
          clearInviteCode()
          try {
            await loginWithWechat('')
            return true
          }
          catch {
            return false
          }
        }
        return false
      }
    })()
    ensureLoginTask = task.finally(() => {
      if (ensureLoginTask === task) {
        ensureLoginTask = null
      }
    })
    return ensureLoginTask
    // #endif
    return Promise.resolve(false)
  }

  return {
    token,
    userInfo,
    needsPhoneAuth,
    phoneAuthDismissed,
    shouldAutoPromptPhoneAuth,
    setLogin,
    clear,
    loadUserInfo,
    loginWithWechat,
    bindPhone,
    ensureLogin,
    dismissPhoneAuth,
    routeToPhoneAuth,
  }
})
