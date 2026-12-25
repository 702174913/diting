/**
 * 积分接口（新后端 /api/client/points**）。
 * 概览里同时下发了质检费率（qcCostPerMinute / qcMinCharge / ocrCostPerImage），
 * 上传页用它估算本次要扣的积分。
 */
import { request } from './request'
import type { PointTransaction, PointsSummary } from '@/types/api'

/** 积分概览：余额、今日签到、质检费率 */
export function fetchPoints(token: string): Promise<PointsSummary> {
  return request<PointsSummary>({ url: '/api/client/points', token })
}

/** 每日签到：每天一次，重复签到返回 409 */
export function checkin(token: string): Promise<PointsSummary> {
  return request<PointsSummary>({ url: '/api/client/points/checkin', method: 'POST', token })
}

/** 上报积分到期订阅授权：前端调用 wx.requestSubscribeMessage 后上报 */
export function reportExpirySubscription(subscribed: boolean, token: string): Promise<null> {
  return request<null>({
    url: '/api/client/points/expiry-subscription',
    method: 'POST',
    token,
    data: { subscribed },
  })
}

/** 积分明细：direction = all / income / consume */
export function fetchPointTransactions(
  token: string,
  page = 0,
  size = 20,
  direction: 'all' | 'income' | 'consume' = 'all',
): Promise<{ items: PointTransaction[], total: number, page: number, size: number }> {
  return request<{ items: PointTransaction[], total: number, page: number, size: number }>({
    url: '/api/client/points/transactions',
    token,
    query: { page, size, direction },
  })
}
