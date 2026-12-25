/**
 * 协议接口：以新后端公共接口 `GET /api/legal/list` 与 `GET /api/legal/{key}` 为准（无需登录）。
 * 协议清单优先使用列表接口，接口不可用时回落到本地固定 key 兜底；正文是富文本 HTML，原样渲染。
 * 版本号不在独立字段里，用 updatedAt 作为「当前看到的是哪一版」的快照。
 * 接口不可用时回落到本地兜底正文，保证注册页/协议页仍能展示。
 */
import { LEGAL_KEYS, fetchLegal, fetchLegalList, isSafeLegalKey } from './legal'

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
  'service-agreement': '<p>递听用于催收通话录音的转写与质检。使用本服务即表示你确认对上传内容拥有合法处理权限。</p><p>本服务不构成法律意见，也不作为处理结果承诺。</p>',
  'privacy-policy': '<p>我们只在为你完成本次转写与质检所需的范围内处理你的录音与文字内容。</p><p>不会用于训练模型，不会提供给任何第三方。</p>',
  'personal-info-authorization': '<p>你授权我们在服务期间处理本次上传的音频、图片及其转写结果，用于生成质检记录。</p><p>你可以随时发起删除。</p>',
  'recording-authorization': '<p>你确认已取得通话各方的必要授权，方可上传该段录音。</p><p>请勿上传你无权处理的通话录音。</p>',
  'user-rules': '<p>“递听”提供通话录音转写、图片文字识别及基于规则库的形式化比对服务，服务输出为技术分析结果，不构成法律意见。</p><p>本技术分析报告不具有证据效力，仅供您本人了解本次通话情况参考；报告内容需经人工复核确认后方可作为质检结论使用。</p>',
}

const FALLBACK_TITLE: Record<string, string> = {
  'service-agreement': '软件许可及服务协议',
  'privacy-policy': '隐私保护指引',
  'personal-info-authorization': '个人信息收集与使用授权书',
  'recording-authorization': '通话录音与语音识别授权协议',
  'user-rules': '用户使用规则与免责声明',
}

function normalizeList(items: unknown): AgreementItem[] {
  if (!Array.isArray(items)) {
    return []
  }
  return items
    .filter((item): item is { key: string, title?: string, updatedAt?: string } =>
      Boolean(item) && typeof item === 'object'
      && typeof (item as { key?: unknown }).key === 'string'
      && isSafeLegalKey((item as { key: string }).key))
    .map((item) => {
      const key = item.key.trim()
      return {
        key,
        title: (typeof item.title === 'string' && item.title.trim()) || FALLBACK_TITLE[key] || key,
        version: typeof item.updatedAt === 'string' ? item.updatedAt : '',
      }
    })
}

/** 协议清单优先使用 GET /api/legal/list；列表接口不可用时逐条尝试兜底 key */
export async function fetchAgreements(): Promise<AgreementItem[]> {
  try {
    const fromList = normalizeList(await fetchLegalList())
    if (fromList.length > 0) {
      return fromList
    }
  }
  catch {
    // 列表接口不可用时回落固定清单
  }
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
  const trimmed = key.trim()
  if (!isSafeLegalKey(trimmed)) {
    throw new Error('协议不存在')
  }
  const fallbackTitle = FALLBACK_TITLE[trimmed]
  try {
    const doc = await fetchLegal(trimmed)
    return { key: trimmed, title: doc.title || fallbackTitle || trimmed, version: doc.updatedAt || '', contentHtml: doc.content }
  }
  catch {
    if (!fallbackTitle) {
      throw new Error('协议不存在')
    }
    // 接口不可用时走兜底正文，保证协议页仍可阅读
    return { key: trimmed, title: fallbackTitle, version: '', contentHtml: FALLBACK_CONTENT[trimmed] ?? '' }
  }
}
