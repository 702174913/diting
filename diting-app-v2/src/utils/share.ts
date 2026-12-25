import { useUserStore } from '@/stores/user'
import { getInviteCode, sharePath } from '@/utils/referral'

/**
 * 递听小程序 AppID（与 src/manifest.json、生产构建配置保持一致）。
 * 明文 URL Scheme 直接由前端拼接，无需调用微信服务端接口。
 */
export const WECHAT_MINI_APP_ID = 'wxfa7745168137154b'

export type WechatUrlSchemeEnv = 'release' | 'trial' | 'develop'

/**
 * 生成微信明文 URL Scheme，用于在短信 / 网页等微信外场景打开小程序。
 * 小程序页面路径形如 `/pages/home/index?invite=CODE`，需要拆成 path 与 query：
 * path 不能携带参数，query 需要整体 URL 编码。
 */
export function buildWechatUrlScheme(
  miniProgramPath: string,
  options: { appId?: string, envVersion?: WechatUrlSchemeEnv } = {},
): string {
  const trimmed = (miniProgramPath || '').trim()
  const hashIndex = trimmed.indexOf('#')
  const raw = hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed
  const queryIndex = raw.indexOf('?')
  const rawPath = queryIndex >= 0 ? raw.slice(0, queryIndex) : raw
  const query = queryIndex >= 0 ? raw.slice(queryIndex + 1) : ''
  const path = rawPath.replace(/^\/+/, '').replace(/[^\w\-/]/g, '') || 'pages/home/index'
  const appId = (options.appId || WECHAT_MINI_APP_ID).trim()
  const envVersion = options.envVersion || 'release'
  const params = [`appid=${appId}`, `path=${path}`]
  if (query) {
    params.push(`query=${encodeURIComponent(query)}`)
  }
  params.push(`env_version=${envVersion}`)
  return `weixin://dl/business/?${params.join('&')}`
}

/**
 * 生成分享内容：路径带上当前登录用户的邀请码（?invite=CODE）。
 * 接收方进入后由 `captureParentUserId` 接住，注册时作为 inviteCode 上报。
 *
 * 注意：`onShareAppMessage` 必须在页面文件里直接调用（小程序编译器按源码静态识别
 * 页面运行时钩子），所以这里只返回内容工厂，由页面注册钩子。
 */
export function useShareContent(
  path: string,
  title: string,
  imageUrl?: string,
  fallbackUserInviteCode?: () => string,
) {
  const userStore = useUserStore()
  return () => {
    // 已登录用户只带自己的邀请码，避免在 userInfo 尚未返回时误带别人分享进来的归因码
    const code = userStore.token
      ? (userStore.userInfo?.inviteCode || fallbackUserInviteCode?.() || '')
      : (getInviteCode() || '')
    return {
      title,
      path: sharePath(path, code),
      ...(imageUrl ? { imageUrl } : {}),
    }
  }
}
