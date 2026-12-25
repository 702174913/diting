<script setup lang="ts">
/**
 * 用户协议正文（S19）：冷启动授权页与注册页共用的协议清单，公开访问，无需登录。
 * 数量由后端 `/api/legal/{key}` 固定清单决定，前端不写死。
 * 正文是 admin 后台富文本维护的 HTML，原样渲染。
 */
import { onLoad, onShareAppMessage } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { fetchAgreementDetail } from '@/api/agreement'
import type { AgreementDetail } from '@/api/agreement'
import { messageOf } from '@/utils/errors'
import { useShareContent } from '@/utils/share'

// #ifdef MP-WEIXIN
onShareAppMessage(useShareContent('/pages/home/index', '递听 · 那段通话，有人替你再听一遍'))
// #endif

const detail = ref<AgreementDetail | null>(null)
const loading = ref(true)
const errorText = ref('')
const agreementKey = ref('')

/** 清理后台富文本中的可执行标签、事件属性与危险协议，避免 H5 端 rich-text 注入风险 */
function sanitizeRichHtml(html: string): string {
  return (html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/<embed\b[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["'])\s*(?:javascript|vbscript):[\s\S]*?\2/gi, '$1=$2#$2')
}

const safeHtml = computed(() => sanitizeRichHtml(detail.value?.contentHtml ?? ''))

async function loadAgreement() {
  const key = agreementKey.value
  if (!key) {
    errorText.value = '缺少协议标识'
    loading.value = false
    return
  }
  loading.value = true
  errorText.value = ''
  try {
    const result = await fetchAgreementDetail(key)
    detail.value = result
    // 导航栏标题跟着具体协议走：多份协议共用一个页面，标题不能永远是「用户协议」
    try {
      uni.setNavigationBarTitle({ title: result.title })
    }
    catch {
      // 标题不是关键路径，忽略容器差异
    }
  }
  catch (error) {
    errorText.value = messageOf(error)
  }
  finally {
    loading.value = false
  }
}

onLoad(async (query) => {
  const rawKey = typeof query?.key === 'string' ? query.key : ''
  let key = rawKey
  // 协议标识可能是中文协议名，路由里被编码过：解一次码；未编码时解码是空操作
  try {
    key = decodeURIComponent(rawKey)
  }
  catch {
    key = rawKey
  }
  agreementKey.value = key
  await loadAgreement()
})
</script>

<template>
  <view class="agreement-page">
    <view v-if="detail" class="agreement-body">
      <text class="agreement-kicker">递听 · 用户协议</text>
      <text class="agreement-title">{{ detail.title }}</text>
      <text class="agreement-version">{{ detail.version ? `更新于 ${detail.version.slice(0, 10)}` : '' }}</text>
      <rich-text class="agreement-content" :nodes="safeHtml" />
    </view>
    <view v-else class="agreement-state">
      <text>{{ loading ? '正在载入…' : (errorText || '协议暂时无法加载') }}</text>
      <button v-if="!loading && agreementKey" class="btn btn-soft agreement-retry" @click="loadAgreement">
        重新加载
      </button>
    </view>
  </view>
</template>

<style scoped>
.agreement-page {
  min-height: 100vh;
  background: var(--bg);
}
.agreement-body {
  padding: 18px 20px 48px;
}
.agreement-kicker {
  display: block;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 2px;
  color: var(--sage);
}
.agreement-title {
  display: block;
  margin-top: 8px;
  font-family: var(--serif);
  font-size: 22px;
  font-weight: 600;
  color: var(--ink);
}
.agreement-version {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  color: var(--ink-3);
}
.agreement-content {
  display: block;
  margin-top: 16px;
  font-size: 14px;
  line-height: 1.9;
  color: var(--ink);
}
.agreement-state {
  padding: 60px 20px;
  text-align: center;
  font-size: 14px;
  color: var(--ink-2);
}
.agreement-retry {
  margin-top: 16px;
  min-height: 42px;
}
</style>
