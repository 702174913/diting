<script setup lang="ts">
/**
 * 上传前的同意与积分确认弹层。
 * 定稿要求：上传前明确征求同意、列明本次预计消耗积分与四条承诺，不做含糊表述。
 */
import { computed } from 'vue'
import type { QcCostEstimate } from '@/utils/pointsCost'

interface Props {
  visible: boolean
  filename?: string
  costEstimate?: QcCostEstimate | null
}

const props = withDefaults(defineProps<Props>(), {
  filename: '',
  costEstimate: null,
})

const emit = defineEmits<{
  confirm: []
  cancel: []
}>()

const promises = [
  '上传前会明确征求你同意，随时可以撤回',
  '传输和存储全程加密',
  '处理完可以一键彻底删除，不留副本',
  '不会拿去训练，不会给任何人看',
]

const costHeadline = computed(() => {
  const est = props.costEstimate
  if (!est) {
    return '以提交时核算为准'
  }
  if (est.audioDurationUnknown) {
    return est.totalCost > 0 ? `至少 ${est.totalCost} 积分` : '按实际时长计费'
  }
  return est.totalCost === 0 ? '0 积分（本次免费）' : `${est.totalCost} 积分`
})

const confirmLabel = computed(() => {
  const est = props.costEstimate
  if (!est) {
    return '同意并上传'
  }
  if (est.insufficient) {
    return '积分不足，无法提交'
  }
  if (est.audioDurationUnknown) {
    return est.totalCost > 0 ? `确认并上传（至少 ${est.totalCost} 积分）` : '确认并上传'
  }
  if (est.totalCost === 0) {
    return '同意并免费上传'
  }
  return `确认消耗 ${est.totalCost} 积分并上传`
})
</script>

<template>
  <view v-if="visible" class="mask">
    <view class="backdrop" @click="emit('cancel')" @touchmove.stop.prevent />
    <view class="sheet" @click.stop>
      <view class="head" @touchmove.stop.prevent>
        <text class="sheet-title">
          确认提交与积分消耗
        </text>
        <text v-if="filename" class="sheet-file">
          {{ filename }}
        </text>
      </view>

      <scroll-view scroll-y class="body">
        <view class="cost-box" :class="{ 'cost-box-warn': costEstimate?.insufficient }">
          <view class="cost-head">
            <text class="cost-label">本次消耗积分</text>
            <text class="cost-value" :class="{ 'cost-value-warn': costEstimate?.insufficient }">
              {{ costHeadline }}
            </text>
          </view>
          <view v-if="costEstimate && costEstimate.breakdown.length" class="cost-lines">
            <text v-for="line in costEstimate.breakdown" :key="line" class="cost-line">
              {{ line }}
            </text>
          </view>
          <text v-if="costEstimate" class="cost-meta">
            当前可用 {{ costEstimate.balance }} 积分 · 任务失败自动退回
          </text>
          <text v-else class="cost-meta">
            暂未获取到费率，提交时按系统标准核算 · 任务失败自动退回
          </text>
          <text v-if="costEstimate?.insufficient" class="cost-warn">
            还差 {{ costEstimate.totalCost - costEstimate.balance }} 积分，每日签到可得 {{ costEstimate.checkinReward }} 积分
          </text>
        </view>

        <view v-for="(item, index) in promises" :key="item" class="li" :class="{ 'li-last': index === promises.length - 1 }">
          <text class="li-k">✓</text>
          <text class="li-t">{{ item }}</text>
        </view>
      </scroll-view>

      <view class="foot" @touchmove.stop.prevent>
        <button
          class="btn btn-main btn-block sheet-confirm"
          :disabled="Boolean(costEstimate?.insufficient)"
          @click="emit('confirm')"
        >
          {{ confirmLabel }}
        </button>
        <button class="btn btn-soft btn-block sheet-cancel" @click="emit('cancel')">
          再想想
        </button>
      </view>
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
  z-index: 100;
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
  display: flex;
  flex-direction: column;
  width: 100%;
  max-height: 82vh;
  overflow: hidden;
  /* 兜底：不支持 CSS 变量的环境保持改动前的 28px */
  padding: 22px 22px 28px;
  /*
    uni-app H5 把 tabBar 渲染成 DOM（z-index: 998），会盖住 z-index: 100 的弹层底部。
    --window-bottom 由 uni-h5 注入到 document.documentElement，无需自己算 tabBar 高度：
      H5 端 = tabBar 高度 + env(safe-area-inset-bottom)（已含安全区，不要再加一次 env()）
      小程序端未定义 -> 走 0px 兜底，原生 tabBar 本就在 window 之外
  */
  padding-bottom: calc(28px + var(--window-bottom, 0px));
  background: var(--card);
  border-radius: var(--r-lg) var(--r-lg) 0 0;
}

.head {
  flex-shrink: 0;
}

.body {
  flex: 1;
  min-height: 0;
  max-height: 50vh;
  width: 100%;
}

.foot {
  flex-shrink: 0;
  padding-top: 12px;
}

.sheet-title {
  display: block;
  margin-bottom: 12px;
  font-family: var(--serif);
  font-size: 17px;
  font-weight: 600;
}

.sheet-file {
  display: block;
  margin-bottom: 12px;
  font-size: 12px;
  color: var(--ink-3);
}

.cost-box {
  margin-bottom: 14px;
  padding: 12px 14px;
  background: var(--warm-soft);
  border: 1px solid var(--warm-line);
  border-radius: var(--r-sm, 12px);
}

.cost-box-warn {
  background: #fdf2ef;
  border-color: #f0c2b4;
}

.cost-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.cost-label {
  font-size: 13px;
  color: var(--ink-2);
}

.cost-value {
  font-size: 17px;
  font-weight: 600;
  color: #b05526;
}

.cost-value-warn {
  color: #c23b22;
}

.cost-lines {
  margin-top: 6px;
}

.cost-line {
  display: block;
  font-size: 12px;
  line-height: 1.6;
  color: var(--ink-2);
}

.cost-meta {
  display: block;
  margin-top: 6px;
  font-size: 12px;
  color: var(--ink-3);
}

.cost-warn {
  display: block;
  margin-top: 6px;
  font-size: 12px;
  font-weight: 500;
  color: #c23b22;
}

.sheet-confirm {
  margin-top: 4px;
}

.sheet-confirm[disabled] {
  color: #fffaf6;
  background: linear-gradient(135deg, #e8c6ac, #d9b6a0);
  box-shadow: none;
}

.sheet-cancel {
  margin-top: 10px;
}
</style>
