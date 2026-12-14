/**
 * 协议接口：以新后端公共接口 `GET /api/legal/{key}` 为准（无需登录）。
 * 四份协议由后端固定 key 提供；正文是富文本 HTML，原样渲染。
 * 版本号不在独立字段里，用 updatedAt 作为「当前看到的是哪一版」的快照。
 * 接口不可用时回落到本地兜底正文，保证注册页/协议页仍能展示。
 */
import { LEGAL_KEYS, fetchLegal } from './legal'

export interface AgreementItem {
  key: string
  title: string
  version: string
}

export interface AgreementDetail extends AgreementItem {
  contentHtml: string
}

/** 接口不可用时的兜底正文；接口可用时一律使用接口下发的 content */
const FALLBACK_CONTENT: Record<string, string> = {
  'service-agreement': '<p>谛听用于催收通话录音的转写与质检。使用本服务即表示你确认对上传内容拥有合法处理权限。</p><p>本服务不构成法律意见，也不作为处理结果承诺。</p>',
  'privacy-policy': '<p>我们只在为你完成本次转写与质检所需的范围内处理你的录音与文字内容。</p><p>不会用于训练模型，不会提供给任何第三方。</p>',
  'personal-info-authorization': '<p>你授权我们在服务期间处理本次上传的音频、图片及其转写结果，用于生成质检记录。</p><p>你可以随时发起删除。</p>',
  'recording-authorization': '<p>你确认已取得通话各方的必要授权，方可上传该段录音。</p><p>请勿上传你无权处理的通话录音。</p>',
}

const FALLBACK_TITLE: Record<string, string> = {
  'service-agreement': '软件许可及服务协议',
  'privacy-policy': '隐私保护指引',
  'personal-info-authorization': '个人信息收集与使用授权书',
  'recording-authorization': '通话录音与语音识别授权协议',
}

/** 单份协议的加载失败不拖垮整个清单：逐条尝试，失败的用兜底标题占位 */
export async function fetchAgreements(): Promise<AgreementItem[]> {
  const results = await Promise.allSettled(LEGAL_KEYS.map(key => fetchLegal(key)))
  return results.map((result, index) => {
    const key = LEGAL_KEYS[index]
    if (result.status === 'fulfilled') {
      return { key, title: result.value.title || FALLBACK_TITLE[key] || key, version: result.value.updatedAt || '' }
    }
    return { key, title: FALLBACK_TITLE[key] ?? key, version: '' }
  })
}

export async function fetchAgreementVersions(): Promise<Record<string, string>> {
  const items = await fetchAgreements()
  return items.reduce<Record<string, string>>((acc, item) => {
    acc[item.key] = item.version
    return acc
  }, {})
}

export async function fetchAgreementDetail(key: string): Promise<AgreementDetail> {
  const fallbackTitle = FALLBACK_TITLE[key]
  if (!fallbackTitle) {
    throw new Error('协议不存在')
  }
  try {
    const doc = await fetchLegal(key)
    return { key, title: doc.title || fallbackTitle, version: doc.updatedAt || '', contentHtml: doc.content }
  }
  catch {
    // 接口不可用时走兜底正文，保证协议页仍可阅读
    return { key, title: fallbackTitle, version: '', contentHtml: FALLBACK_CONTENT[key] ?? '' }
  }
}
