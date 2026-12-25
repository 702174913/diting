<script setup lang="ts">
/**
 * 「听过的话」列表项。
 * 三种视觉状态对应定稿：要留意（暖橙）+ 判读中（灰）+ 没发现（柔青）。
 */
import { computed } from 'vue'
import { isRunning as taskRunning } from '@/utils/taskStatus'
import { taskSummary } from '@/utils/taskSummary'
import type { TaskItem } from '@/types/api'
import { formatDateTime, formatDuration } from '@/utils/format'
import waveWarm from '@/static/icons/wave-warm.png'
import clockInk from '@/static/icons/clock-ink.png'
import checkSage from '@/static/icons/check-sage.png'
import trashInk from '@/static/icons/trash-ink.png'

const props = defineProps<{ record: TaskItem }>()
// longpress 必须显式声明并 emit：否则父页面的 @longpress 收不到事件，单条删除入口形同虚设
const emit = defineEmits<{ open: [id: number], longpress: [id: number] }>()

const isRunning = computed(() => taskRunning(props.record.status))

const summary = computed(() => taskSummary(props.record))
const variant = computed(() => summary.value.variant)

/** 列表摘要没有时长字段（后端 summary 不下发），未知时长不显示成「0 秒」 */
const durationText = computed(() => props.record.durationSec > 0 ? formatDuration(props.record.durationSec) : '时长待出')

const icon = computed(() => {
  if (variant.value === 'pass') {
    return checkSage
  }
  return isRunning.value ? clockInk : waveWarm
})

const pillText = computed(() => summary.value.text)

function open() {
  emit('open', props.record.id)
}

function pressLong() {
  emit('longpress', props.record.id)
}
</script>

<template>
  <view class="rec" @click="open" @longpress="pressLong">
    <view class="rec-ic" :class="variant">
      <image class="rec-ic-img" :src="icon" mode="widthFix" />
    </view>
    <view class="rec-mid">
      <text class="rec-ti">{{ formatDateTime(record.createdAt) }}</text>
      <text class="rec-mt">{{ durationText }}</text>
      <text
        class="pill"
        :class="{ 'pill-pass': variant === 'pass', 'pill-run': variant === 'run' }"
      >
        {{ pillText }}
      </text>
    </view>
    <view class="rec-del" role="button" tabindex="0" aria-label="删除记录" @click.stop="pressLong">
      <image class="rec-del-img" :src="trashInk" mode="widthFix" />
    </view>
  </view>
</template>

<style scoped>
.rec-ic-img {
  width: 21px;
  height: 21px;
}

.rec-del {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  margin: -6px -10px -6px 0;
  border-radius: 50%;
}

.rec-del-img {
  width: 18px;
  height: 18px;
  opacity: 0.72;
}
</style>
