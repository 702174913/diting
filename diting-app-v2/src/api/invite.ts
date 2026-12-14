/** 邀请接口（新后端 GET /api/client/invite）。 */
import { request } from './request'
import type { InviteSummary } from '@/types/api'

export function fetchInvite(token: string): Promise<InviteSummary> {
  return request<InviteSummary>({ url: '/api/client/invite', token })
}
