<script setup lang="ts">
/**
 * 积分明细弹层：对接 GET /api/client/points/transactions。
 * 支持按全部 / 收入 / 消费筛选与分页加载。
 */
import { computed, ref, watch } from 'vue'
import { fetchPointTransactions } from '@/api/points'
import type { PointTransaction } from '@/types/api'
import { formatDateTime } from '@/utils/format'
import { messageOf } from '@/utils/errors'

type Direction = 'all' | 'income' | 'consume'

const props = defineProps<{
  visible: boolean
  token: string
}>()

const emit = defineEmits<{
  close: []
}>()

const TYPE_LABELS: Record<string, string> = {
  CHECKIN: '每日签到',
  INVITE: '邀请奖励',
  REGISTER: '注册奖励',
  PHONE_REGISTER: '手机号授权注册奖励',
  FIRST_QC: '首次完成质检奖励',
  STREAK: '连续签到奖励',
  RECHARGE: '后台充值',
  SHARE: '历史分享',
  QC_CONSUME: '质检消费',
  QC_REFUND: '质检失败退回',
  PDF_DOWNLOAD: 'PDF 报告下载',
  EXPIRE: '积分过期',
}

const tabs: { key: Direction, label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'income', label: '收入' },
  { key: 'consume', label: '消费' },
]

const direction = ref<Direction>('all')
const items = ref<PointTransaction[]>([])
const total = ref(0)
const page = ref(0)
const loading = ref(false)
const errorText = ref('')
const PAGE_SIZE = 20
let requestEpoch = 0

const hasMore = computed(() => items.value.length < total.value)

function typeLabel(type: string): string {
  return TYPE_LABELS[type] ?? type
}

function formatExpiry(input: string | null | undefined): string {
  if (!input) {
    return ''
  }
  const parsed = new Date(input.replace(' ', 'T'))
  if (Number.isNaN(parsed.getTime())) {
    const matched = /^(\d{4}-\d{2}-\d{2})/.exec(input.trim())
    return matched ? matched[1] : ''
  }
  const y = parsed.getFullYear()
  const m = String(parsed.getMonth() + 1).padStart(2, '0')
  const d = String(parsed.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function formatPoints(value: number): string {
  return value > 0 ? `+${value}` : String(value)
}

async function load(reset: boolean) {
  if (!props.token) {
    return
  }
  if (!reset && loading.value) {
    return
  }
  const epoch = ++requestEpoch
  const targetPage = reset ? 0 : page.value + 1
  if (reset) {
    items.value = []
    total.value = 0
    page.value = 0
  }
  loading.value = true
  errorText.value = ''
  try {
    const res = await fetchPointTransactions(props.token, targetPage, PAGE_SIZE, direction.value)
    if (epoch !== requestEpoch) {
      return
    }
    items.value = reset ? res.items : [...items.value, ...res.items]
    total.value = res.total
    page.value = res.page
  }
  catch (error) {
    if (epoch === requestEpoch) {
      errorText.value = messageOf(error)
    }
  }
  finally {
    if (epoch === requestEpoch) {
      loading.value = false
    }
  }
}

function switchTab(next: Direction) {
  if (direction.value === next) {
    return
  }
  direction.value = next
  void load(true)
}

watch(() => props.visible, (open) => {
  if (open) {
    direction.value = 'all'
    void load(true)
  }
  else {
    requestEpoch++
    loading.value = false
  }
})
</script>

<template>
  <view v-if="visible" class="mask">
    <view class="backdrop" @click="emit('close')" @touchmove.stop.prevent />
    <view class="sheet" @click.stop>
      <view class="head" @touchmove.stop.prevent>
        <text class="title">
          积分明细
        </text>
        <text class="close" role="button" tabindex="0" @click="emit('close')">
          关闭
        </text>
      </view>

      <view class="tabs" @touchmove.stop.prevent>
        <view
          v-for="tab in tabs"
          :key="tab.key"
          class="tab"
          :class="{ 'tab-on': direction === tab.key }"
          role="button"
          tabindex="0"
          @click="switchTab(tab.key)"
        >
          <text>{{ tab.label }}</text>
        </view>
      </view>

      <scroll-view scroll-y class="body">
        <text v-if="errorText && items.length === 0" class="state state-err">
          {{ errorText }}
        </text>
        <text v-else-if="loading && items.length === 0" class="state">
          正在加载…
        </text>
        <text v-else-if="items.length === 0" class="state">
          暂无积分记录
        </text>
        <view v-else class="rows">
          <view v-for="item in items" :key="item.id" class="row">
            <view class="row-l">
              <text class="row-type">
                {{ typeLabel(item.type) }}
              </text>
              <text v-if="item.remark" class="row-remark">
                {{ item.remark }}
              </text>
              <text class="row-time">
                {{ formatDateTime(item.createdAt) }}
              </text>
              <text v-if="formatExpiry(item.expiresAt)" class="row-time">
                有效期至 {{ formatExpiry(item.expiresAt) }}
              </text>
            </view>
            <text class="row-pts" :class="item.points >= 0 ? 'pts-in' : 'pts-out'">
              {{ formatPoints(item.points) }}
            </text>
          </view>
        </view>

        <text v-if="errorText && items.length > 0" class="more-err">
          {{ errorText }}
        </text>
        <button
          v-if="hasMore"
          class="btn btn-soft btn-block more-btn"
          :disabled="loading"
          @click="load(false)"
        >
          {{ loading ? '加载中…' : errorText && items.length > 0 ? '重试加载更多' : '加载更多' }}
        </button>
      </scroll-view>
    </view>
  </view>
</template>

<style scoped>
.mask {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 1000;
  display: flex;
  align-items: flex-end;
}

.backdrop {
  position: absolute;
  inset: 0;
  background: rgba(46, 42, 38, 0.45);
}

.sheet {
  position: relative;
  z-index: 1;
  box-sizing: border-box;
  width: 100%;
  max-height: 82vh;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  padding: 20px 20px calc(24px + var(--window-bottom, 0px));
  background: var(--card);
  border-radius: var(--r-lg) var(--r-lg) 0 0;
}

.head {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.title {
  font-family: var(--serif);
  font-size: 17px;
  font-weight: 600;
  color: var(--ink);
}

.close {
  font-size: 14px;
  color: var(--ink-3);
}

.tabs {
  flex-shrink: 0;
  display: flex;
  gap: 8px;
  margin-bottom: 12px;
}

.tab {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 36px;
  font-size: 13px;
  color: var(--ink-2);
  background: #fdfbf8;
  border: 1px solid var(--line);
  border-radius: 10px;
}

.tab-on {
  color: #b05526;
  font-weight: 600;
  background: var(--warm-soft);
  border-color: var(--warm);
}

.body {
  flex: 1;
  min-height: 0;
  max-height: 54vh;
  width: 100%;
}

.state {
  display: block;
  padding: 36px 0;
  text-align: center;
  font-size: 13px;
  color: var(--ink-3);
}

.state-err {
  color: #c23b22;
}

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 0;
  border-bottom: 1px solid var(--line);
}

.row-l {
  flex: 1;
  min-width: 0;
}

.row-type {
  display: block;
  font-size: 14px;
  font-weight: 500;
  color: var(--ink);
}

.row-remark {
  display: block;
  margin-top: 2px;
  font-size: 12px;
  color: var(--ink-2);
}

.row-time {
  display: block;
  margin-top: 2px;
  font-size: 11px;
  color: var(--ink-3);
}

.row-pts {
  flex: none;
  font-size: 16px;
  font-weight: 600;
}

.pts-in {
  color: var(--sage);
}

.pts-out {
  color: #b05526;
}

.more-err {
  display: block;
  margin-top: 12px;
  text-align: center;
  font-size: 12.5px;
  color: #c23b22;
}

.more-btn {
  margin-top: 12px;
  min-height: 42px;
  font-size: 14px;
}
</style>
