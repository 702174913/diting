/**
 * 认证接口（新后端 /api/client/auth/** 与 /api/client/user/**）。
 * 账号密码登录/注册仅 H5 使用；微信小程序使用 /api/client/auth/wechat-login。
 * 登录与注册为公共接口（无需 Bearer）；JWT 有效期 7200 秒，过期后重新登录。
 */
import { ApiError, request } from './request'
import type { LoginData, LoginResult, UserInfo, UserResponse } from '@/types/api'
import { clearInviteCode, getInviteCode } from '@/utils/referral'

function toUserInfo(user: UserResponse): UserInfo {
  return {
    id: user.id,
    username: user.username,
    nickname: user.nickname,
    phone: user.phone || '',
    email: user.email || '',
    hasPassword: true,
    hasWechat: false,
    pointsBalance: user.pointsBalance,
    inviteCode: user.inviteCode,
    phoneBound: user.phoneBound ?? Boolean(user.phone),
    needPhoneAuth: user.needPhoneAuth ?? false,
    expirySubscribeEnabled: user.expirySubscribeEnabled ?? false,
  }
}

export async function loginByPassword(username: string, password: string): Promise<LoginResult> {
  const data = await request<LoginData>({
    url: '/api/client/auth/login',
    method: 'POST',
    token: '',
    data: { username, password },
  })
  return { token: data.token, userInfo: toUserInfo(data.user), isNewUser: false }
}

/**
 * 微信小程序登录：POST /api/client/auth/wechat-login。
 * code 为 wx.login 临时凭证；首次登录由服务端自动建号，inviteCode 仅在首次登录时绑定邀请关系。
 * 返回结构与账号密码登录一致（LoginResponse）。
 */
export async function loginByWechat(code: string, inviteCode?: string, phoneCode?: string): Promise<LoginResult> {
  const data = await request<LoginData>({
    url: '/api/client/auth/wechat-login',
    method: 'POST',
    token: '',
    data: {
      code,
      inviteCode: inviteCode?.trim() || undefined,
      phoneCode: phoneCode?.trim() || undefined,
    },
  })
  return { token: data.token, userInfo: toUserInfo(data.user), isNewUser: false }
}

/** 已登录微信用户单独完成手机号授权绑定：POST /api/client/auth/wechat-phone */
export async function bindWechatPhone(phoneCode: string, token: string): Promise<UserInfo> {
  const user = await request<UserResponse>({
    url: '/api/client/auth/wechat-phone',
    method: 'POST',
    token,
    data: { phoneCode: phoneCode.trim() },
  })
  return toUserInfo(user)
}

export interface RegisterExtras {
  phone?: string
  email?: string
  inviteCode?: string
}

/** 注册成功返回 UserResponse（HTTP 201）；带邀请码时绑定邀请关系 */
export async function registerAccount(
  username: string,
  password: string,
  _agreed: boolean,
  _seenVersions: Record<string, unknown>,
  nickname = '',
  extras?: RegisterExtras,
): Promise<LoginResult> {
  const inviteCode = extras?.inviteCode?.trim() || getInviteCode()
  const phone = extras?.phone?.trim() || ''
  const email = extras?.email?.trim() || ''
  const user = await request<UserResponse>({
    url: '/api/client/auth/register',
    method: 'POST',
    token: '',
    data: {
      username,
      password,
      nickname: nickname || undefined,
      phone: phone || undefined,
      email: email || undefined,
      inviteCode: inviteCode || undefined,
    },
  })
  // 归因只提交一次：注册成功即清除本地邀请码
  clearInviteCode()
  // 注册成功后直接用同一组凭据登录，拿到 JWT 与完整用户信息
  try {
    const login = await loginByPassword(username, password)
    return { token: login.token, userInfo: login.userInfo ?? toUserInfo(user), isNewUser: true }
  }
  catch {
    // 使用非 0 错误码，避免 errors.ts 的 messageOf 把 code=0 覆盖成通用「网络不稳定」文案
    throw new ApiError(500, '账号已注册成功，自动登录失败，请直接登录', 'REGISTER_AUTO_LOGIN_FAILED')
  }
}

/** 当前用户：GET /api/client/user/me */
export async function fetchUserInfo(token: string): Promise<UserInfo> {
  const user = await request<UserResponse>({ url: '/api/client/user/me', token })
  return toUserInfo(user)
}

/** 修改资料：PUT /api/client/user/me */
export async function updateProfile(
  token: string,
  profile: { nickname?: string, phone?: string, email?: string },
): Promise<UserInfo> {
  const user = await request<UserResponse>({
    url: '/api/client/user/me',
    method: 'PUT',
    token,
    data: profile,
  })
  return toUserInfo(user)
}

/** 修改密码：PUT /api/client/auth/password；成功后 data 为 null，需用新密码重新登录 */
export function changePassword(token: string, oldPassword: string, newPassword: string): Promise<null> {
  return request<null>({
    url: '/api/client/auth/password',
    method: 'PUT',
    token,
    data: { oldPassword, newPassword },
  })
}
