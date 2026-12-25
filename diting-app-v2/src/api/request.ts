/**
 * 服务端统一信封：{ code, message, data }。
 * code === 0 表示成功，其余一律 reject 成 ApiError，避免调用方把失败当成功。
 * 登录态通过 Authorization: Bearer 头传递；失败响应的 HTTP 状态码与业务 code 一致。
 * 接口前缀 /api/client/**（客户端）、/api/legal/**（公共）。
 */
import { clearToken, getToken } from '@/utils/authToken'

export interface Envelope<T> {
  code: number
  message: string | null
  data: T
  /** 细分业务错误标识，例如 PHONE_AUTH_REQUIRED */
  errorCode?: string | null
}

const SUCCESS_CODE = 0

/** 登录态失效：HTTP 401（未登录或 token 过期）。命中后清本地登录态并触发跳转登录。 */
const TOKEN_EXPIRED_CODES = new Set([401])

/** 业务码是否代表登录态失效，供调用方复用（避免把过期当普通失败提示） */
export function isTokenExpiredCode(code: number): boolean {
  return TOKEN_EXPIRED_CODES.has(code)
}

export class ApiError extends Error {
  readonly code: number
  readonly symbol: string | null

  constructor(code: number, message: string, symbol?: string | null) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.symbol = symbol ?? null
  }
}

export interface RequestOptions {
  url: string
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  /** 请求体：JSON 接口的任意可序列化对象 */
  data?: unknown
  /** 不传则用本地存储的登录态；显式传入用于少数需要切换身份的调用 */
  token?: string
  /** 查询串：GET 参数或要拼到 URL 后的内容 */
  query?: Record<string, unknown>
}

/** 接口基址：默认打到本地后端，可用 VITE_BASE_URL 覆盖；去掉结尾斜杠，避免拼出 `//path` */
export const BASE_URL = (import.meta.env.VITE_BASE_URL || 'http://127.0.0.1:8080').replace(/\/+$/, '')

let unauthorizedHandler: (() => void) | null = null
let phoneAuthRequiredHandler: (() => void) | null = null

/** 登录态失效（401）时由 store 注册的回调负责清理内存状态与引导重新登录 */
export function onUnauthorized(handler: () => void) {
  unauthorizedHandler = handler
}

/** 未完成微信手机号授权（403 PHONE_AUTH_REQUIRED）时由 store 注册的回调负责引导授权 */
export function onPhoneAuthRequired(handler: () => void) {
  phoneAuthRequiredHandler = handler
}

function handleUnauthorized() {
  clearToken()
  unauthorizedHandler?.()
}

function symbolOf(body: Envelope<unknown> | undefined, code: number): string | null {
  const errorCode = typeof body?.errorCode === 'string' ? body.errorCode.trim() : ''
  return errorCode || symbolFor(code)
}

/** 把 HTTP/业务码翻译成本项目 errors.ts 认识的 symbol */
function symbolFor(code: number): string | null {
  switch (code) {
    case 401:
      return 'UNAUTHORIZED'
    case 402:
      return 'POINTS_SHORT'
    case 403:
      return 'FORBIDDEN'
    case 409:
      return 'CONFLICT'
    case 410:
      return 'LINK_EXPIRED'
    case 422:
      return 'UNPROCESSABLE'
    case 429:
      return 'QUOTA_EXCEEDED'
    case 503:
      return 'UNAVAILABLE'
    default:
      return null
  }
}

/** 日期参数用 yyyy-MM-dd；其余 query 值按字符串拼接 */
export function encodeQuery(data: Record<string, unknown> | undefined): string {
  if (!data) {
    return ''
  }
  return Object.entries(data)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&')
}

/** 普通请求、multipart 上传和 PDF 错误信封共用同一鉴权失效处理。 */
export function unwrapEnvelope<T>(raw: unknown, statusCode: number, token: string): T {
  const body = raw as Envelope<T> | undefined
  const code = statusCode >= 400 ? statusCode : body?.code
  if (isTokenExpiredCode(code ?? 0) && Boolean(token) && token === getToken()) {
    handleUnauthorized()
  }
  if (statusCode >= 400) {
    const symbol = symbolOf(body, statusCode)
    if (symbol === 'PHONE_AUTH_REQUIRED' && Boolean(token) && token === getToken()) {
      phoneAuthRequiredHandler?.()
    }
    throw new ApiError(statusCode, body?.message || `请求失败（HTTP ${statusCode}）`, symbol)
  }
  if (!body || typeof body.code !== 'number') {
    throw new ApiError(statusCode, `响应格式不符合预期（HTTP ${statusCode}）`)
  }
  if (body.code !== SUCCESS_CODE) {
    const symbol = symbolOf(body, body.code)
    if (symbol === 'PHONE_AUTH_REQUIRED' && Boolean(token) && token === getToken()) {
      phoneAuthRequiredHandler?.()
    }
    throw new ApiError(body.code, body.message || '请求失败', symbol)
  }
  return body.data
}

/** Bearer 头：除登录/注册/公共接口外都要求带登录态 */
export function bearerHeader(token: string): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {}
}

function withQuery(url: string, query: Record<string, unknown> | undefined): string {
  const search = encodeQuery(query)
  if (!search) {
    return url
  }
  return `${url}${url.includes('?') ? '&' : '?'}${search}`
}

/** H5 使用 fetch 显式 omit，包含同源场景；仅关闭 XHR withCredentials 不能禁用同源 cookie。 */
async function requestInBrowser<T>(options: RequestOptions, token: string): Promise<T> {
  const method = options.method ?? 'GET'
  const url = withQuery(`${BASE_URL}${options.url}`, options.query)
  const init: RequestInit = { method, credentials: 'omit', headers: bearerHeader(token) }
  if (method !== 'GET') {
    init.headers = { ...init.headers, 'Content-Type': 'application/json; charset=UTF-8' }
    init.body = options.data ? JSON.stringify(options.data) : undefined
  }
  try {
    const response = await fetch(url, init)
    let body: unknown
    try {
      body = await response.json()
    }
    catch {
      // HTTP 错误或非信封响应统一交给解析器报错。
    }
    return unwrapEnvelope<T>(body, response.status, token)
  }
  catch (error) {
    if (error instanceof ApiError) {
      throw error
    }
    throw new ApiError(0, '网络异常，请稍后重试')
  }
}

export function request<T>(options: RequestOptions): Promise<T> {
  const token = options.token ?? getToken()
  if (typeof document !== 'undefined' && typeof fetch === 'function') {
    return requestInBrowser<T>(options, token)
  }
  return new Promise<T>((resolve, reject) => {
    uni.request({
      url: withQuery(`${BASE_URL}${options.url}`, options.query),
      method: options.method ?? 'GET',
      data: options.data as string | Record<string, unknown> | ArrayBuffer | undefined,
      header: {
        ...bearerHeader(token),
        'Content-Type': 'application/json; charset=UTF-8',
      },
      withCredentials: false,
      success: (res) => {
        try {
          resolve(unwrapEnvelope<T>(res.data, res.statusCode, token))
        }
        catch (error) {
          reject(error)
        }
      },
      fail: (err) => {
        reject(new ApiError(0, (err as { errMsg?: string })?.errMsg ?? '网络异常，请稍后重试'))
      },
    })
  })
}
