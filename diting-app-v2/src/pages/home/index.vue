<script setup lang="ts">
/**
 * Tab 1「首页」——面向焦虑中的新用户的首屏。
 * 目标：先把人留下来，再谈功能。情绪安抚在前，行动号召在后。
 */
import { onLoad, onShareAppMessage, onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import StatusBar from '@/components/StatusBar.vue'
import HeroCard from '@/components/HeroCard.vue'
import RecordCard from '@/components/RecordCard.vue'
import { RECORD_DELETE_SUPPORTED, deleteRecording, fetchTaskList } from '@/api/record'
import { useUserStore } from '@/stores/user'
import { greeting } from '@/utils/format'
import { messageOf } from '@/utils/errors'
import type { TaskItem } from '@/types/api'
import { requireH5Login } from '@/utils/h5Auth'
import { hasOnboarded } from '@/utils/onboard'
import { hasFullAccess, needsConsentGate } from '@/utils/consentGate'
import { IS_H5 } from '@/utils/platform'
import { captureParentUserId } from '@/utils/referral'
import { useShareContent } from '@/utils/share'
import logo from '@/static/logo.png'

const userStore = useUserStore()
const records = ref<TaskItem[]>([])
const total = ref<number | null>(null)
const loading = ref(false)
const loadError = ref(false)
let requestEpoch = 0
const hello = greeting()
/** 冷启动没同意条款时，首页保留浏览，但顶部提示「功能受限」 */
const restricted = ref(!hasFullAccess())
const phoneAuthBanner = ref(false)
const deletingIds = new Set<number>()

onLoad(query => captureParentUserId(query))
// #ifdef MP-WEIXIN
onShareAppMessage(useShareContent('/pages/home/index', '递听 · 那段通话，有人替你再听一遍'))
// #endif

function openConsent() {
  uni.navigateTo({ url: '/pages/consent/index' })
}

function openPhoneAuth() {
  if (typeof userStore.routeToPhoneAuth === 'function') {
    userStore.routeToPhoneAuth({ force: true })
  }
  else {
    uni.navigateTo({ url: '/pages/phone-auth/index' })
  }
}

/** 首屏只露最近 4 段，其余去「记录」看 */
const preview = computed(() => records.value.slice(0, 4))

async function load() {
  const epoch = ++requestEpoch
  records.value = []
  total.value = null
  loadError.value = false
  let token = userStore.token
  if (!IS_H5 && !token && hasFullAccess() && typeof userStore.ensureLogin === 'function') {
    loading.value = true
    try {
      if (await userStore.ensureLogin()) {
        token = userStore.token
      }
    }
    catch {
      // 登录失败时按未登录态处理
    }
    if (epoch !== requestEpoch) {
      return
    }
  }
  if (!token) {
    loading.value = false
    return
  }
  if (userStore.needsPhoneAuth) {
    phoneAuthBanner.value = true
    loading.value = false
    return
  }
  loading.value = true
  try {
    const result = await fetchTaskList(token, 1, 20)
    if (epoch !== requestEpoch || userStore.token !== token) {
      return
    }
    records.value = result.items
    total.value = result.total
  }
  catch {
    if (epoch === requestEpoch && userStore.token === token) {
      loadError.value = true
    }
  }
  finally {
    if (epoch === requestEpoch) {
      loading.value = false
    }
  }
}

function goUpload() {
  uni.switchTab({ url: '/pages/upload/index' })
}

function goHistory() {
  uni.switchTab({ url: '/pages/history/index' })
}

/** 处理中/已完成都进记录页：那一页自己轮询、自己讲进度，不再分两个入口 */
function open(record: TaskItem) {
  uni.navigateTo({ url: `/pages/report/detail?id=${record.id}` })
}

/** 单条删除：二次确认后调用后端并立即从首页预览移除 */
async function remove(record: TaskItem) {
  if (!RECORD_DELETE_SUPPORTED) {
    return
  }
  if (!hasFullAccess()) {
    openConsent()
    return
  }
  if (deletingIds.has(record.id)) {
    return
  }
  const token = userStore.token
  if (!token) {
    return
  }
  deletingIds.add(record.id)
  try {
    const confirmed = await new Promise<boolean>((resolve) => {
      uni.showModal({
        title: '删除这段记录',
        content: '删除后录音与记录都不再可读，且无法恢复。',
        confirmColor: '#C96434',
        success: res => resolve(res.confirm),
        fail: () => resolve(false),
      })
    })
    if (!confirmed || userStore.token !== token) {
      return
    }
    const job = await deleteRecording(record.id, token)
    if (userStore.token !== token) {
      return
    }
    records.value = records.value.filter(item => item.id !== record.id)
    if (total.value !== null) {
      total.value = Math.max(0, total.value - 1)
    }
    uni.showToast({
      title: job.status === 'DELETED' || job.status === 'COMPLETED' ? '已删除' : '已删除，正在清理原件',
      icon: 'none',
    })
  }
  catch (error) {
    uni.showToast({ title: messageOf(error), icon: 'none' })
  }
  finally {
    deletingIds.delete(record.id)
  }
}

/** 引导只在首次使用时弹一次；本次运行内即使首页反复 onShow 也不再进 */
let onboardPrompted = false

function promptOnboardingOnce(): boolean {
  if (onboardPrompted || hasOnboarded()) {
    return false
  }
  onboardPrompted = true
  uni.navigateTo({ url: '/pages/welcome/index' })
  return true
}

onShow(() => {
  if (typeof needsConsentGate === 'function' && needsConsentGate()) {
    uni.navigateTo({ url: '/pages/consent/index' })
    return
  }
  // 首次使用先把三步讲完，再谈登录与列表：引导页是覆盖整屏的，
  // 这里直接返回，免得同一轮 onShow 里再 navigateTo 登录页，两个跳转互相顶掉。
  // 从引导页返回时 onShow 会再触发一次，那时 onboardPrompted 已置位，正常加载。
  if (promptOnboardingOnce()) {
    return
  }
  restricted.value = !hasFullAccess()
  if (requireH5Login(userStore.token, 'home')) {
    if (userStore.shouldAutoPromptPhoneAuth) {
      phoneAuthBanner.value = true
      ++requestEpoch
      records.value = []
      total.value = null
      loading.value = false
      loadError.value = false
      if (typeof userStore.routeToPhoneAuth === 'function') {
        userStore.routeToPhoneAuth()
      }
      else {
        uni.navigateTo({ url: '/pages/phone-auth/index' })
      }
      return
    }
    if (userStore.needsPhoneAuth) {
      phoneAuthBanner.value = true
      ++requestEpoch
      records.value = []
      total.value = null
      loading.value = false
      loadError.value = false
      return
    }
    phoneAuthBanner.value = false
    void load()
  }
  else {
    phoneAuthBanner.value = false
    ++requestEpoch
    records.value = []
    total.value = null
    loading.value = false
    loadError.value = false
  }
})
</script>

<template>
  <view class="page">
    <StatusBar />

    <view class="greet">
      <view class="greet-l">
        <text class="greet-hi">{{ hello }}</text>
        <text class="greet-who">递听一直在</text>
      </view>
      <view class="avatar">
        <image class="avatar-img" :src="logo" mode="aspectFit" />
      </view>
    </view>

    <HeroCard
      title="那段通话，有人替你再听一遍"
      description="你听得出情绪，听不出问题的地方，交给递听。它不评判你，只把那几句话找出来。"
      button-text="上传录音，让它听一遍"
      caption="按积分计费，签到与邀请都能攒"
      tip-text="你的录音只用于这一次判读，作任何别的用途之前都会先问过你。"
      @action="goUpload"
    />

    <view v-if="restricted" class="restricted" role="button" tabindex="0" @click="openConsent">
      <text class="restricted-t">还没同意条款：可以随便看看，上传和删除要先同意</text>
      <text class="restricted-go">去授权</text>
    </view>
    <view v-else-if="phoneAuthBanner" class="restricted" role="button" tabindex="0" @click="openPhoneAuth">
      <text class="restricted-t">授权手机号后可使用上传与记录功能</text>
      <text class="restricted-go">去授权</text>
    </view>

    <view class="sec">
      <text class="sec-h2">听过的话</text>
      <text class="sec-all" @click="goHistory">{{ total === null ? (loading ? '加载中' : '—') : `${total} 段` }}</text>
    </view>

    <RecordCard
      v-for="record in preview"
      :key="record.id"
      :record="record"
      @longpress="remove(record)"
      @open="open(record)"
    />

    <view v-if="loadError" class="empty">
      <text class="empty-text">记录读取失败，请检查网络后重试</text>
      <text class="sec-all" role="button" tabindex="0" @click="load">重新加载</text>
    </view>
    <view v-else-if="loading" class="empty">
      <text class="empty-text">正在读取最近的记录…</text>
    </view>
    <view v-else-if="total === 0" class="empty">
      <text class="empty-text">还没有听过的话，去上传一段录音吧</text>
    </view>

    <view class="care">
      <text class="care-p">我们不判谁欠谁<text class="care-br" /><text>只判断哪句话可能有问题</text></text>
      <text class="care-fine">欠的钱要还，说的话也要算数。这一点，我们从来不含糊。</text>
    </view>

    <text class="note">
      <text class="note-line">本服务仅记录通话内容，不构成法律意见，</text>
      <text class="note-line">不作为处理结果承诺。</text>
    </text>
  </view>
</template>

<style scoped>
.page {
  min-height: 100vh;
  padding-bottom: 40px;
  background: var(--bg);
}

/* #ifdef MP-WEIXIN */
.avatar {
  margin-top: 28px;
}
/* #endif */

.avatar-img {
  width: 40px;
  height: 40px;
  border-radius: 50%;
}

.care-br {
  display: block;
}

/*
  空态/错误态与「态度」卡之间的间距。
  全局 .empty 只有 padding-top: 100px、没有下内边距，而 .care 是 margin: 0 20px 14px、
  没有上外边距，两者原本是 0 间距（「重新加载」几乎贴住卡片顶边）。
  只在本页补回，不放进 App.vue：history 页的 .empty 后面接的是带 margin-top 的
  .note，report 页的 .empty 是页尾，改全局会连带改动它们既有的留白节奏。
*/
.empty {
  padding-bottom: 28px;
}

/* 受限提示：一条可点的横幅，不挡住首屏内容 */
.restricted {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 0 20px 14px;
  padding: 11px 14px;
  background: var(--warm-soft);
  border: 1px solid var(--warm-line);
  border-radius: var(--r-md);
}

.restricted-t {
  flex: 1;
  font-size: 12px;
  line-height: 1.6;
  color: #b05526;
}

.restricted-go {
  flex: none;
  font-size: 12.5px;
  color: #b05526;
}
</style>
