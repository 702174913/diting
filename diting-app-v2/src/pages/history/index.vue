<script setup lang="ts">
/**
 * Tab 3「记录」——全部听过的话。
 * 每一条都进同一个记录页：处理中它会自己轮询，处理完直接给正式内容。
 */
import { onShareAppMessage, onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import StatusBar from '@/components/StatusBar.vue'
import RecordCard from '@/components/RecordCard.vue'
import { RECORD_DELETE_SUPPORTED, deleteRecording, fetchTaskList } from '@/api/record'
import { useUserStore } from '@/stores/user'
import type { TaskItem } from '@/types/api'
import { hasMore, mergePage, nextPage } from '@/utils/paging'
import { messageOf } from '@/utils/errors'
import { requireH5Login } from '@/utils/h5Auth'
import { hasFullAccess } from '@/utils/consentGate'
import { useShareContent } from '@/utils/share'

const userStore = useUserStore()
const records = ref<TaskItem[]>([])
const loading = ref(true)
const loadError = ref(false)
const loadingMore = ref(false)
const phoneAuthBanner = ref(false)
const page = ref(1)
const more = ref(false)
let requestEpoch = 0
const deletingIds = new Set<number>()

// #ifdef MP-WEIXIN
onShareAppMessage(useShareContent('/pages/home/index', '递听 · 那段通话，有人替你再听一遍'))
// #endif

function openPhoneAuth() {
  if (typeof userStore.routeToPhoneAuth === 'function') {
    userStore.routeToPhoneAuth({ force: true })
  }
  else {
    uni.navigateTo({ url: '/pages/phone-auth/index' })
  }
}

/** 重新加载第一页（进入页面、删除后刷新都走这里） */
async function load() {
  if (!requireH5Login(userStore.token, 'history')) {
    ++requestEpoch
    records.value = []
    more.value = false
    loading.value = false
    loadError.value = false
    phoneAuthBanner.value = false
    return
  }
  const epoch = ++requestEpoch
  loading.value = true
  loadError.value = false
  let token = userStore.token
  // #ifndef H5
  if (!token && hasFullAccess() && typeof userStore.ensureLogin === 'function' && await userStore.ensureLogin()) {
    token = userStore.token
  }
  // #endif
  if (epoch !== requestEpoch) {
    return
  }
  if (userStore.shouldAutoPromptPhoneAuth) {
    phoneAuthBanner.value = true
    records.value = []
    more.value = false
    loading.value = false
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
    records.value = []
    more.value = false
    loading.value = false
    return
  }
  phoneAuthBanner.value = false
  if (!token) {
    records.value = []
    more.value = false
    loading.value = false
    return
  }
  try {
    page.value = 1
    const result = await fetchTaskList(token, 1, 20)
    if (epoch !== requestEpoch || userStore.token !== token) {
      return
    }
    records.value = mergePage<TaskItem>([], result)
    more.value = hasMore(records.value, result)
  }
  catch (error) {
    if (epoch === requestEpoch && userStore.token === token) {
      loadError.value = true
      uni.showToast({ title: messageOf(error), icon: 'none' })
    }
  }
  finally {
    if (epoch === requestEpoch) {
      loading.value = false
    }
  }
}

/** 加载下一页：按 id 去重，避免重复项 */
async function loadMore() {
  const token = userStore.token
  if (!token || loadingMore.value || !more.value) {
    return
  }
  const epoch = requestEpoch
  loadingMore.value = true
  try {
    const next = nextPage(page.value)
    const result = await fetchTaskList(token, next, 20)
    if (epoch !== requestEpoch || userStore.token !== token) {
      return
    }
    records.value = mergePage(records.value, result)
    page.value = next
    more.value = hasMore(records.value, result)
  }
  catch (error) {
    if (epoch === requestEpoch && userStore.token === token) {
      uni.showToast({ title: messageOf(error), icon: 'none' })
    }
  }
  finally {
    loadingMore.value = false
  }
}

/** 单条删除：二次确认 → 立即从列表移除 → 提示清理状态 */
async function remove(record: TaskItem) {
  if (!RECORD_DELETE_SUPPORTED) {
    return
  }
  if (!hasFullAccess()) {
    uni.navigateTo({ url: '/pages/consent/index' })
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
    ++requestEpoch
    records.value = records.value.filter(item => item.id !== record.id)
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

function open(record: TaskItem) {
  uni.navigateTo({ url: `/pages/report/detail?id=${record.id}` })
}

onShow(load)
</script>

<template>
  <view class="page">
    <StatusBar />

    <view class="greet">
      <view class="greet-l">
        <text class="greet-hi">记录</text>
        <text class="greet-who">听过的话</text>
      </view>
      <text class="sec-all">{{ records.length }} 段</text>
    </view>

    <view v-if="phoneAuthBanner" class="phone-banner" role="button" tabindex="0" @click="openPhoneAuth">
      <text class="phone-banner-t">授权手机号后查看记录</text>
      <text class="phone-banner-go">去授权</text>
    </view>

    <RecordCard
      v-for="record in records"
      :key="record.id"
      :record="record"
      @longpress="remove(record)"
      @open="open(record)"
    />

    <view v-if="loadError && !loading && records.length === 0" class="empty">
      <text class="empty-text">记录读取失败，请检查网络后重试</text>
      <text class="retry-link" role="button" tabindex="0" @click="load">重新加载</text>
    </view>
    <view v-else-if="!loading && !phoneAuthBanner && records.length === 0" class="empty">
      <text class="empty-text">
        {{ userStore.token ? '还没有听过的话，去上传一段录音吧' : '登录后，才能看到属于你的记录' }}
      </text>
    </view>

    <text class="note">
      <text class="note-line">记录只对通话内容做转写与标注，</text>
      <text class="note-line">不构成法律意见，不作为处理结果承诺。</text>
    </text>
    <view v-if="more" class="load-more">
      <button class="btn btn-soft btn-block" :disabled="loadingMore" @click="loadMore">
        {{ loadingMore ? '加载中…' : '看更早的记录' }}
      </button>
    </view>
    <view v-else-if="records.length > 0" class="load-end">
      <text class="muted">没有更多了</text>
    </view>
  </view>
</template>

<style scoped>
.page {
  min-height: 100vh;
  padding-bottom: 40px;
  background: var(--bg);
}

.greet-l {
  flex: 1;
}

.phone-banner {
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

.phone-banner-t {
  flex: 1;
  font-size: 12px;
  line-height: 1.6;
  color: #b05526;
}

.phone-banner-go {
  flex: none;
  font-size: 12.5px;
  color: #b05526;
}

.retry-link {
  margin-top: 8px;
  font-size: 13px;
  color: #b05526;
}

/* #ifdef MP-WEIXIN */
.greet .sec-all {
  margin-top: 16px;
}
/* #endif */

.load-end {
  margin: 14px 20px 0;
  text-align: center;
}
</style>
