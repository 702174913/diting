/** 弹框题目来源：新后端 /api/client/qc/analyze/popup-questions（需要登录）。 */
import { fetchPopupQuestions } from './qc'
import { buildSurveyQuestions } from '@/utils/survey'
import type { SurveyQuestion } from '@/utils/survey'

/**
 * 每次打开问卷都重新拉取最新题目和选项。
 * 不做会话级缓存：后台调整题目/选项后，用户重新打开就能看到最新口径。
 */
export function fetchSurveyQuestions(token: string): Promise<SurveyQuestion[]> {
  return fetchPopupQuestions(token)
    .then(items => buildSurveyQuestions(items))
    .then((list) => {
      if (list.length === 0) {
        throw new Error('题目加载失败')
      }
      return list
    })
}
