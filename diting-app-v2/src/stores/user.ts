import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { LoginResult, UserInfo } from '@/types/api'
import { fetchUserInfo, loginByWechat } from '@/api/auth'
import { ApiError, onUnauthorized } from '@/api/request'
import { clearToken, getToken, setToken } from '@/utils/authToken'
import { redirectAfterUnauthorized } from '@/utils/h5Auth'
import { isJwtExpired } from '@/utils/jwt'
import { clearInviteCode, getInviteCode } from '@/utils/referral'

export const useUserStore = defineStore('user', () => {
  const token = ref<string>(getToken())
  const userInfo = ref<UserInfo | null>(null)

  function setLogin(value: string, info?: UserInfo) {
    token.value = value
    setToken(value)
    userInfo.value = info ?? userInfo.value
  }

  function clear() {
    token.value = ''
    userInfo.value = null
    clearToken()
  }

  // 请求层遇到 401 会清掉本地登录态并回调这里，页面据此引导重新登录
  onUnauthorized(() => {
    token.value = ''
    userInfo.value = null
    redirectAfterUnauthorized()
  })

  /** 拉取并缓存用户信息，供各页面复用，避免重复请求 */
  async function loadUserInfo() {
    if (!token.value) {
      return
    }
    userInfo.value = await fetchUserInfo(token.value)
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
  async function loginWithWechat(inviteCode?: string): Promise<LoginResult> {
    const code = await getWechatLoginCode()
    const invite = (inviteCode ?? getInviteCode() ?? '').trim()
    const result = await loginByWechat(code, invite || undefined)
    setLogin(result.token, result.userInfo)
    clearInviteCode()
    return result
  }

  /**
   * 无有效登录态时静默微信登录（自动带本地邀请码），失败不跳登录页，由调用方提示重试。
   * H5 登录统一由 requireH5Login 跳转账号密码登录页，这里不处理。
   */
  async function ensureLogin(): Promise<boolean> {
    if (token.value && !isJwtExpired(token.value)) {
      return true
    }
    if (token.value) {
      token.value = ''
      userInfo.value = null
      clearToken()
    }
    // #ifndef H5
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
    // #endif
    return false
  }

  return { token, userInfo, setLogin, clear, loadUserInfo, loginWithWechat, ensureLogin }
})
