/** 弹框题目来源：新后端 /api/client/qc/analyze/popup-questions（需要登录）。 */
import { fetchPopupQuestions } from './qc'
import { buildSurveyQuestions } from '@/utils/survey'
import type { SurveyQuestion } from '@/utils/survey'

let cached: Promise<SurveyQuestion[]> | null = null
let cachedToken = ''

/** 只缓存同一身份的成功请求；失败可重试 */
export function fetchSurveyQuestions(token: string): Promise<SurveyQuestion[]> {
  if (!cached || cachedToken !== token) {
    const pending = fetchPopupQuestions(token)
      .then(items => buildSurveyQuestions(items))
      .then((list) => {
        if (list.length === 0) {
          throw new Error('题目加载失败')
        }
        return list
      })
      .catch((error) => {
        if (cached === pending) {
          cached = null
          cachedToken = ''
        }
        throw error
      })
    cached = pending
    cachedToken = token
  }
  return cached
}

export function clearSurveyCache(): void {
  cached = null
  cachedToken = ''
}
