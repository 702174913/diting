import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { UserInfo } from '@/types/api'
import { fetchUserInfo } from '@/api/auth'
import { onUnauthorized } from '@/api/request'
import { clearToken, getToken, setToken } from '@/utils/authToken'
import { redirectAfterUnauthorized } from '@/utils/h5Auth'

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

  /**
   * 新后端只有账号密码登录（/api/client/auth/login），没有微信 code 登录。
   * 没有本地登录态时引导到登录页；成功后调用方负责继续原动作。
   */
  async function ensureLogin(): Promise<boolean> {
    if (token.value) {
      return true
    }
    // #ifdef MP-WEIXIN
    uni.navigateTo({ url: '/pages/login/index' })
    // #endif
    return false
  }

  return { token, userInfo, setLogin, clear, loadUserInfo, ensureLogin }
})
