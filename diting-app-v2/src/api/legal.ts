/**
 * 法律条文（公共接口 GET /api/legal/{key}，无需登录）。
 * 支持的 key 由后端固定：service-agreement / privacy-policy /
 * personal-info-authorization / recording-authorization。
 */
import { request } from './request'

export interface LegalDocument {
  key: string
  title: string
  content: string
  updatedBy: string
  updatedAt: string
}

export const LEGAL_KEYS = [
  'service-agreement',
  'privacy-policy',
  'personal-info-authorization',
  'recording-authorization',
] as const

export type LegalKey = (typeof LEGAL_KEYS)[number]

/** key 合法性由本表收口：非法 key 直接 404，不发无意义请求 */
export function isLegalKey(key: string): key is LegalKey {
  return (LEGAL_KEYS as readonly string[]).includes(key)
}

export function fetchLegal(key: string): Promise<LegalDocument> {
  return request<LegalDocument>({ url: `/api/legal/${key}`, token: '' })
}
