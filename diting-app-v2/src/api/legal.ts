/**
 * 法律条文（公共接口 GET /api/legal/{key}，无需登录）。
 * 支持的 key 由后端固定：service-agreement / privacy-policy /
 * personal-info-authorization / recording-authorization / user-rules。
 * 协议清单优先以 GET /api/legal/list 为准，LEGAL_KEYS 仅作接口不可用时的兜底。
 */
import { request } from './request'

export interface LegalDocument {
  key: string
  title: string
  content: string
  updatedBy: string
  updatedAt: string
}

export interface LegalListItem {
  key: string
  title: string
  updatedAt: string
}

export const LEGAL_KEYS = [
  'service-agreement',
  'privacy-policy',
  'personal-info-authorization',
  'recording-authorization',
  'user-rules',
] as const

export type LegalKey = (typeof LEGAL_KEYS)[number]

/** 协议 key 安全校验：防路径穿越、查询串/片段注入与控制字符 */
export function isSafeLegalKey(key: string): boolean {
  const trimmed = key.trim()
  if (!trimmed || trimmed.length > 128) {
    return false
  }
  if (trimmed.includes('..') || /[\\/?#\x00-\x1F\x7F]/.test(trimmed)) {
    return false
  }
  return true
}

/** key 合法性由本表收口：非法 key 直接 404，不发无意义请求 */
export function isLegalKey(key: string): key is LegalKey {
  return (LEGAL_KEYS as readonly string[]).includes(key)
}

export function fetchLegal(key: string): Promise<LegalDocument> {
  const trimmed = key.trim()
  if (!isSafeLegalKey(trimmed)) {
    return Promise.reject(new Error('协议标识不合法'))
  }
  return request<LegalDocument>({ url: `/api/legal/${encodeURIComponent(trimmed)}`, token: '' })
}

/** 公共协议清单（后端新增/调整协议后前端自动跟随，不再写死数量） */
export function fetchLegalList(): Promise<LegalListItem[]> {
  return request<LegalListItem[]>({ url: '/api/legal/list', token: '' })
}
