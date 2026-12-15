<script setup lang="ts">
/**
 * Tab 4「安心」——把边界写在明处。
 * 这一屏不卖功能，只回答「你会不会拿我的东西去做别的」。
 * 不该做的事逐条列出，比任何承诺话术都更可信。
 * 同时承载积分与邀请（新后端 /api/client/points、/api/client/invite）。
 */
import { onShareAppMessage, onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import StatusBar from '@/components/StatusBar.vue'
import PointsTransactionsSheet from '@/components/PointsTransactionsSheet.vue'
import AccountSettingsSheet from '@/components/AccountSettingsSheet.vue'
import { messageOf } from '@/utils/errors'
import { formatDateTime } from '@/utils/format'
import { useUserStore } from '@/stores/user'
import { requireH5Login } from '@/utils/h5Auth'
import { IS_H5 } from '@/utils/platform'
import { getDeletionReceipt } from '@/utils/deletionReceipt'
import { useShareContent } from '@/utils/share'
import { checkin, fetchPoints } from '@/api/points'
import { fetchInvite } from '@/api/invite'
import type { InviteSummary, PointsSummary, UserInfo } from '@/types/api'
import { ApiError, BASE_URL } from '@/api/request'

const userStore = useUserStore()
const points = ref<PointsSummary | null>(null)
const invite = ref<InviteSummary | null>(null)
const checkingIn = ref(false)
const loggingIn = ref(false)
const txVisible = ref(false)
const accountSheetVisible = ref(false)
const accountSheetMode = ref<'profile' | 'password'>('profile')
const inviteesOpen = ref(false)
const sheetOpen = computed(() => txVisible.value || accountSheetVisible.value)

const accountInitial = computed(() => {
  const info = userStore.userInfo
  const raw = (info?.nickname || info?.username || '我').trim()
  return raw ? raw.slice(0, 1).toUpperCase() : '我'
})

const accountName = computed(() => {
  const info = userStore.userInfo
  if (!info) {
    return '已登录用户'
  }
  return info.nickname || info.username
})

const accountSub = computed(() => {
  const info = userStore.userInfo
  if (!info) {
    return ''
  }
  const parts: string[] = [`@${info.username}`]
  if (info.phone) {
    parts.push(info.phone.replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2'))
  }
  else if (info.email) {
    parts.push(info.email)
  }
  return parts.join(' · ')
})

function formatExpiryDate(iso: string | null | undefined): string {
  if (!iso) {
    return ''
  }
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) {
    return iso.slice(0, 10)
  }
  const y = parsed.getFullYear()
  const m = String(parsed.getMonth() + 1).padStart(2, '0')
  const d = String(parsed.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

// #ifdef MP-WEIXIN
onShareAppMessage(useShareContent('/pages/home/index', '谛听 · 那段通话，有人替你再听一遍'))
// #endif

/** 一句话里需要加重语气的一段。小程序不支持 v-html，改用嵌套 text 分段渲染 */
interface Segment {
  text: string
  bold?: boolean
}

const notDoing: Segment[][] = [
  [{ text: '不教拖延、不教失联，' }, { text: '不教怎么不还钱', bold: true }],
  [{ text: '不承诺结果，不说包受理、不停催' }],
  [{ text: '不代理投诉，不代写材料' }],
  [{ text: '不评价你的债务本身' }],
  [{ text: '不攻击任何机构和个人' }],
]

const privacy: Segment[][] = [
  [{ text: '上传前' }, { text: '征求同意', bold: true }, { text: '，随时撤回' }],
  [{ text: '全链路加密', bold: true }],
  [{ text: '一键撤回，' }, { text: '清理状态可查', bold: true }],
  [{ text: '数据用途' }, { text: '以隐私协议为准', bold: true }],
]

const faqs = [
  {
    q: '录音会保存多久？',
    a: '原始录音从上传起保留 30 天，到期后停止签发下载；文字记录与判读结果的保留时长按平台策略执行。发起删除后撤销账号访问，已签发的短期链接可能到期前仍有效；清理完成以作业状态为准。已下载到你设备上的副本无法回收。',
  },
  {
    q: '判读结果是怎么来的？',
    a: '按平台已启用的规则逐句对照：命中就给证据与原文位置，需要回应的窗口内没回应就算缺失。没有说话人角色时，涉及角色的规则不会下结论。这不是法律意见，也不代表处理结果。',
  },
  {
    q: '这段录音能当成证据用吗？',
    a: '我们不对效力下判断。能做的是：把通话完整写出来，把有问题的句子逐条标注、附上依据，整理成你可以连同原始录音一起提交的东西。认不认，由受理方决定。',
  },
  {
    q: '方言和很吵的地方能听清吗？',
    a: '常见方言和一般嘈杂环境可以。听不准的地方我们会单独标出来，不会当作结论。',
  },
  {
    q: '要等多久？',
    a: '一般几分钟。比较长或者比较吵的录音会慢一点，列表里能看到进度。',
  },
  {
    q: '怎么收费？',
    a: '按积分计费：录音按分钟、图片按张，提交前会算清本次要扣多少。签到、注册奖励、邀请好友都能攒积分；任务失败会自动退回已扣积分，PDF 报告首次下载单独计费。',
  },
  {
    q: '别人会知道我用过吗？',
    a: '上传前会征求同意。处理完可发起删除；账号访问先撤销，原件在短期链接过期后再次清理。已经下载的副本无法由平台回收。',
  },
  {
    q: '这份记录一定能派上用场吗？',
    a: '不能给承诺。建议连同原始录音一起提交，并且不要剪辑录音。',
  },
]

const openIndex = ref<number>(-1)

function toggle(index: number) {
  openIndex.value = openIndex.value === index ? -1 : index
}

function openPrivacy() {
  uni.navigateTo({ url: '/pages/privacy/index' })
}

/** 重看三步介绍：引导只在首次自动弹，之后从这里手动进入 */
function openGuide() {
  uni.navigateTo({ url: '/pages/welcome/index' })
}

/** 每日签到：重复签到由后端 409 拒绝，前端按「已签到」处理 */
async function doCheckin() {
  const token = userStore.token
  if (!token || checkingIn.value || points.value?.checkedInToday) {
    return
  }
  checkingIn.value = true
  try {
    const summary = await checkin(token)
    if (token === userStore.token) {
      points.value = summary
      uni.showToast({ title: `签到成功，+${summary.checkinReward} 积分`, icon: 'none' })
    }
  }
  catch (error) {
    if (error instanceof ApiError && (error.code === 409 || error.symbol === 'CONFLICT')) {
      // 今天已经签过：把本地状态对齐成已签到
      await loadPoints().catch(() => {})
      uni.showToast({ title: '今天已经签过了', icon: 'none' })
    }
    else {
      uni.showToast({ title: messageOf(error), icon: 'none' })
    }
  }
  finally {
    checkingIn.value = false
  }
}

async function loadPoints() {
  const token = userStore.token
  if (!token) {
    return
  }
  const [pointsResult, inviteResult] = await Promise.allSettled([fetchPoints(token), fetchInvite(token)])
  if (token === userStore.token) {
    if (pointsResult.status === 'fulfilled') {
      points.value = pointsResult.value
    }
    if (inviteResult.status === 'fulfilled') {
      invite.value = inviteResult.value
    }
  }
}

function copyInviteCode() {
  const code = invite.value?.inviteCode || userStore.userInfo?.inviteCode
  if (!code) {
    return
  }
  uni.setClipboardData({
    data: code,
    success: () => uni.showToast({ title: '邀请码已复制', icon: 'none' }),
    fail: () => uni.showToast({ title: '复制失败，请手动记录', icon: 'none' }),
  })
}

function copyInviteLink() {
  const path = invite.value?.invitePath
  if (!path) {
    return
  }
  const fullUrl = /^https?:\/\//i.test(path)
    ? path
    : `${BASE_URL.replace(/\/$/, '')}${path.startsWith('/') ? '' : '/'}${path}`
  uni.setClipboardData({
    data: fullUrl,
    success: () => uni.showToast({ title: '邀请链接已复制', icon: 'none' }),
    fail: () => uni.showToast({ title: '复制失败，请稍后重试', icon: 'none' }),
  })
}

function openAccountSheet(mode: 'profile' | 'password') {
  accountSheetMode.value = mode
  accountSheetVisible.value = true
}

function handleProfileUpdated(updated: UserInfo) {
  userStore.setLogin(userStore.token, updated)
  accountSheetVisible.value = false
  uni.showToast({ title: '资料已保存', icon: 'none' })
}

async function openLogin() {
  if (IS_H5) {
    // #ifdef H5
    uni.navigateTo({ url: '/pages/login/index?returnTab=about' })
    // #endif
    return
  }
  if (loggingIn.value) {
    return
  }
  loggingIn.value = true
  try {
    const signed = await userStore.ensureLogin()
    if (!signed) {
      uni.showToast({ title: '微信登录失败，请稍后重试', icon: 'none' })
      return
    }
    void loadPoints().catch(() => {})
  }
  catch (error) {
    uni.showToast({ title: messageOf(error), icon: 'none' })
  }
  finally {
    loggingIn.value = false
  }
}

function handlePasswordChanged() {
  accountSheetVisible.value = false
  userStore.clear()
  points.value = null
  invite.value = null
  uni.showToast({ title: '密码已修改，请重新登录', icon: 'none' })
  openLogin()
}

function logoutHint(): string {
  // #ifdef H5
  return '退出后需要重新输入账号密码登录，确定退出吗？'
  // #endif
  // #ifndef H5
  return '退出后需要重新登录，确定退出吗？'
  // #endif
}

function confirmLogout() {
  if (!userStore.token) {
    return
  }
  const doLogout = () => {
    userStore.clear()
    points.value = null
    invite.value = null
    uni.showToast({ title: '已退出登录', icon: 'none' })
    // H5 去账号密码登录页；小程序退出后留在当前页展示未登录状态，避免静默登录立刻把人又登回去
    if (IS_H5) {
      void openLogin()
    }
  }
  if (typeof uni?.showModal !== 'function') {
    doLogout()
    return
  }
  uni.showModal({
    title: '退出登录',
    content: logoutHint(),
    confirmText: '退出',
    cancelText: '取消',
    success: (res) => {
      if (res.confirm) {
        doLogout()
      }
    },
  })
}

onShow(() => {
  // 已注销的用户仍可从安心页进入清理状态，不应被 H5 登录门禁拦回登录页。
  if (!userStore.token && getDeletionReceipt()) {
    return
  }
  if (requireH5Login(userStore.token, 'about')) {
    if (userStore.token && !userStore.userInfo) {
      void userStore.loadUserInfo().catch(() => {})
    }
    void loadPoints().catch(() => {})
  }
})
</script>

<template>
  <page-meta :page-style="sheetOpen ? 'overflow: hidden;' : ''" />
  <view class="page">
    <StatusBar />

    <view class="greet">
      <view class="greet-l">
        <text class="greet-hi">我的与安心</text>
        <text class="greet-who">账号、积分与边界</text>
      </view>
    </view>

    <!-- 顶部：账号信息 -->
    <view v-if="userStore.token" class="top-card profile-card">
      <view class="profile-head">
        <view class="avatar-badge">
          <text class="avatar-char">{{ accountInitial }}</text>
        </view>
        <view class="profile-meta">
          <text class="profile-name">{{ accountName }}</text>
          <text v-if="accountSub" class="profile-sub">{{ accountSub }}</text>
        </view>
        <view class="logout-pill" role="button" tabindex="0" @click="confirmLogout">
          <text class="logout-pill-t">退出登录</text>
        </view>
      </view>
      <view class="profile-actions">
        <view class="action-chip" role="button" tabindex="0" @click="openAccountSheet('profile')">
          <text class="action-chip-t">修改个人资料</text>
        </view>
        <!-- #ifdef H5 -->
        <view class="action-chip" role="button" tabindex="0" @click="openAccountSheet('password')">
          <text class="action-chip-t">修改密码</text>
        </view>
        <!-- #endif -->
      </view>
    </view>

    <view v-else class="top-card guest-card">
      <view class="guest-head">
        <!-- #ifdef H5 -->
        <text class="guest-title">登录 / 注册账号</text>
        <text class="guest-sub">登录后可管理积分余额、每日签到与好友邀请奖励</text>
        <!-- #endif -->
        <!-- #ifndef H5 -->
        <text class="guest-title">微信登录</text>
        <text class="guest-sub">微信登录后可管理积分余额、每日签到与好友邀请奖励</text>
        <!-- #endif -->
      </view>
      <!-- #ifdef H5 -->
      <button class="btn btn-main btn-block guest-btn" @click="openLogin">
        立即登录或注册
      </button>
      <!-- #endif -->
      <!-- #ifndef H5 -->
      <button class="btn btn-main btn-block guest-btn" :disabled="loggingIn" @click="openLogin">
        {{ loggingIn ? '登录中…' : '立即登录' }}
      </button>
      <!-- #endif -->
    </view>

    <!-- 顶部：我的积分 -->
    <view v-if="userStore.token" class="top-card points-card">
      <view class="points-hero">
        <view class="points-left">
          <text class="points-kicker">可用积分</text>
          <view class="points-num-row">
            <text class="points-num">{{ points?.balance ?? 0 }}</text>
            <text class="points-unit">分</text>
          </view>
        </view>
        <view
          v-if="points && points.checkedInToday"
          class="checkin-pill checkin-done"
        >
          <text class="checkin-done-t">✓ 今日已签到</text>
        </view>
        <view
          v-else
          class="checkin-pill checkin-go"
          role="button"
          tabindex="0"
          @click="doCheckin"
        >
          <text class="checkin-go-t">{{ checkingIn ? '签到中…' : `签到 +${points?.checkinReward ?? 5} 分` }}</text>
        </view>
      </view>

      <view v-if="points && (points.expiringSoonPoints > 0 || points.nextExpiryAt)" class="points-tags">
        <text v-if="points.expiringSoonPoints > 0" class="tag-pill tag-warn">
          7 天内到期 {{ points.expiringSoonPoints }} 分
        </text>
        <text v-if="points.nextExpiryAt" class="tag-pill tag-soft">
          最近到期 {{ formatExpiryDate(points.nextExpiryAt) }}
        </text>
      </view>

      <view class="points-foot">
        <text class="points-rule">质检与首次下载 PDF 扣积分，失败自动退回</text>
        <view class="tx-link" role="button" tabindex="0" @click="txVisible = true">
          <text class="tx-link-t">查看积分明细 →</text>
        </view>
      </view>
    </view>

    <!-- 顶部：邀请好友 -->
    <view v-if="userStore.token" class="top-card invite-card">
      <view class="invite-head">
        <text class="card-title">邀请好友</text>
        <text v-if="invite" class="reward-badge">每邀 1 人得 {{ invite.rewardPerInvite }} 分</text>
      </view>

      <view v-if="invite" class="invite-code-box">
        <view class="invite-code-left">
          <text class="invite-code-label">我的邀请码</text>
          <text class="invite-code-val">{{ invite.inviteCode }}</text>
        </view>
        <view class="invite-code-btns">
          <view class="mini-btn mini-btn-main" role="button" tabindex="0" @click="copyInviteCode">
            <text class="mini-btn-main-t">复制码</text>
          </view>
          <view
            v-if="invite.invitePath"
            class="mini-btn mini-btn-soft"
            role="button"
            tabindex="0"
            @click="copyInviteLink"
          >
            <text class="mini-btn-soft-t">复制邀请链接</text>
          </view>
        </view>
      </view>

      <view v-if="invite" class="stat-grid">
        <view class="stat-tile">
          <text class="stat-val">{{ invite.inviteCount }}</text>
          <text class="stat-lbl">已邀请(人)</text>
        </view>
        <view class="stat-tile">
          <text class="stat-val">{{ invite.totalReward }}</text>
          <text class="stat-lbl">累计获赠(分)</text>
        </view>
        <view class="stat-tile">
          <text class="stat-val">{{ invite.todayRewardCount }}/{{ invite.dailyLimit }}</text>
          <text class="stat-lbl">今日奖励次数</text>
        </view>
      </view>

      <view
        v-if="invite && invite.invitees && invite.invitees.length > 0"
        class="invitees-toggle"
        role="button"
        tabindex="0"
        @click="inviteesOpen = !inviteesOpen"
      >
        <view class="faq-q">
          <text class="li-t faq-q-text">受邀好友列表（{{ invite.invitees.length }} 人）</text>
          <text class="faq-sign" :class="{ 'faq-sign-open': inviteesOpen }">＋</text>
        </view>
        <view v-if="inviteesOpen" class="invitees">
          <view v-for="person in invite.invitees" :key="person.userId" class="invitee-row">
            <text class="invitee-name">{{ person.nickname || person.username }}</text>
            <text class="invitee-time">{{ formatDateTime(person.registeredAt) }}</text>
          </view>
        </view>
      </view>
    </view>

    <view class="care">
      <text class="care-p">欠的钱要还<text class="care-br" /><text>说的话也要算数</text></text>
      <text class="care-fine">这是谛听的态度，也是它一千年前就定下的规矩。</text>
    </view>

    <view class="list">
      <text class="list-t">怎么用</text>
      <view class="li li-last li-link" role="button" tabindex="0" @click="openGuide">
        <text class="li-k">→</text>
        <text class="li-t">再看一遍三步介绍</text>
      </view>
    </view>

    <view class="list">
      <text class="list-t">我们不做的事</text>
      <view
        v-for="(segments, index) in notDoing"
        :key="index"
        class="li"
        :class="{ 'li-last': index === notDoing.length - 1 }"
      >
        <text class="li-k no">✕</text>
        <text class="li-t"><text v-for="(seg, i) in segments" :key="i" :class="{ 'li-b': seg.bold }">{{ seg.text }}</text></text>
      </view>
    </view>

    <view class="list">
      <text class="list-t">数据与隐私</text>
      <view v-for="(segments, index) in privacy" :key="index" class="li">
        <text class="li-k">✓</text>
        <text class="li-t"><text v-for="(seg, i) in segments" :key="i" :class="{ 'li-b': seg.bold }">{{ seg.text }}</text></text>
      </view>
      <view class="li li-last li-link" @click="openPrivacy">
        <text class="li-k">→</text>
        <text class="li-t">查看数据删除与清理状态</text>
      </view>
    </view>

    <view class="list">
      <text class="list-t">你可能想问</text>
      <view
        v-for="(faq, index) in faqs"
        :key="faq.q"
        class="li li-col"
        :class="{ 'li-last': index === faqs.length - 1 }"
        @click="toggle(index)"
      >
        <view class="faq-q">
          <text class="li-t faq-q-text">{{ faq.q }}</text>
          <text class="faq-sign" :class="{ 'faq-sign-open': openIndex === index }">＋</text>
        </view>
        <text v-if="openIndex === index" class="faq-a">{{ faq.a }}</text>
      </view>
    </view>

    <view class="list">
      <text class="list-t">名字的来历</text>
      <view class="li li-last">
        <text class="li-k">·</text>
        <text class="li-t">
          谛听，读 <text class="li-b">dì tīng</text>，就是「侧耳细听」。《西游记》里它是地藏座下的神兽，<text class="li-b">伏地一听，辨万物真假</text>。两个孙悟空没人分得清的时候，是它听出来的。
        </text>
      </view>
    </view>

    <text class="note">
      <text class="note-line">谛听 · 催收录音质检</text>
      <text class="note-line">一听辨是非</text>
    </text>

    <PointsTransactionsSheet
      :visible="txVisible"
      :token="userStore.token"
      @close="txVisible = false"
    />

    <AccountSettingsSheet
      :visible="accountSheetVisible"
      :mode="accountSheetMode"
      :token="userStore.token"
      :user-info="userStore.userInfo"
      @close="accountSheetVisible = false"
      @profile-updated="handleProfileUpdated"
      @password-changed="handlePasswordChanged"
    />
  </view>
</template>

<style scoped>
.page {
  min-height: 100vh;
  padding-bottom: 40px;
  background: var(--bg);
}

.care-br {
  display: block;
}

.top-card {
  margin: 0 20px 14px;
  padding: 18px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--r-lg);
  box-shadow: var(--sh);
}

/* ---------- 账号信息卡 ---------- */
.profile-head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.avatar-badge {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 46px;
  height: 46px;
  border-radius: 50%;
  background: linear-gradient(135deg, #e58a56, #c96434);
  box-shadow: 0 6px 16px -6px rgba(201, 100, 52, 0.55);
}

.avatar-char {
  font-family: var(--serif);
  font-size: 19px;
  font-weight: 600;
  color: #ffffff;
  line-height: 1;
}

.profile-meta {
  flex: 1;
  min-width: 0;
}

.profile-name {
  display: block;
  font-family: var(--serif);
  font-size: 17px;
  font-weight: 600;
  color: var(--ink);
  line-height: 1.35;
}

.profile-sub {
  display: block;
  margin-top: 2px;
  font-size: 12px;
  color: var(--ink-3);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.logout-pill {
  flex: none;
  padding: 6px 12px;
  border-radius: 999px;
  background: #fdf2ef;
  border: 1px solid #f2ccc2;
}

.logout-pill-t {
  font-size: 12px;
  font-weight: 500;
  color: #c23b22;
}

.profile-actions {
  display: flex;
  gap: 10px;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px dashed var(--line);
}

.action-chip {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 36px;
  border-radius: 10px;
  background: #fdfbf8;
  border: 1px solid var(--line);
}

.action-chip-t {
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-2);
}

.guest-card {
  background: linear-gradient(160deg, #fff8f1, #fbeee2);
  border-color: var(--warm-line);
}

.guest-title {
  display: block;
  font-family: var(--serif);
  font-size: 18px;
  font-weight: 600;
  color: var(--ink);
}

.guest-sub {
  display: block;
  margin-top: 4px;
  font-size: 12.5px;
  color: var(--ink-2);
}

.guest-btn {
  margin-top: 14px;
  min-height: 46px;
}

/* ---------- 积分仪表盘卡 ---------- */
.points-card {
  padding: 0;
  overflow: hidden;
}

.points-hero {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 18px;
  background: linear-gradient(135deg, #fff6ee, #fdeee1);
  border-bottom: 1px solid var(--warm-line);
}

.points-kicker {
  display: block;
  font-size: 12px;
  color: #9e5a34;
}

.points-num-row {
  display: flex;
  align-items: baseline;
  gap: 4px;
  margin-top: 2px;
}

.points-num {
  font-family: var(--serif);
  font-size: 32px;
  font-weight: 700;
  line-height: 1.15;
  color: #b05526;
}

.points-unit {
  font-size: 13px;
  color: #9e5a34;
}

.checkin-pill {
  flex: none;
  padding: 9px 15px;
  border-radius: 999px;
}

.checkin-go {
  background: linear-gradient(135deg, #e58a56, #c96434);
  box-shadow: 0 8px 18px -8px rgba(201, 100, 52, 0.6);
}

.checkin-go-t {
  font-size: 13px;
  font-weight: 600;
  color: #ffffff;
}

.checkin-done {
  background: var(--sage-soft);
  border: 1px solid #d5e5d9;
}

.checkin-done-t {
  font-size: 12.5px;
  font-weight: 500;
  color: #4c6b57;
}

.points-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 12px 18px 0;
}

.tag-pill {
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 11.5px;
}

.tag-warn {
  background: #fdf2ef;
  border: 1px solid #f2ccc2;
  color: #c23b22;
}

.tag-soft {
  background: #fdfbf8;
  border: 1px solid var(--line);
  color: var(--ink-2);
}

.points-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 18px 14px;
}

.points-rule {
  flex: 1;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--ink-3);
}

.tx-link {
  flex: none;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--warm-soft);
  border: 1px solid var(--warm-line);
}

.tx-link-t {
  font-size: 12px;
  font-weight: 500;
  color: #b05526;
}

/* ---------- 邀请好友卡 ---------- */
.invite-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.card-title {
  font-family: var(--serif);
  font-size: 16px;
  font-weight: 600;
  color: var(--ink);
}

.reward-badge {
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--sage-soft);
  border: 1px solid #d5e5d9;
  font-size: 11.5px;
  font-weight: 500;
  color: #4c6b57;
}

.invite-code-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 12px;
  padding: 12px 14px;
  border-radius: var(--r-sm);
  background: #fdfbf8;
  border: 1px dashed var(--warm-line);
}

.invite-code-left {
  min-width: 0;
}

.invite-code-label {
  display: block;
  font-size: 11px;
  color: var(--ink-3);
}

.invite-code-val {
  display: block;
  margin-top: 2px;
  font-size: 18px;
  font-weight: 700;
  letter-spacing: 1.5px;
  color: #b05526;
}

.invite-code-btns {
  display: flex;
  flex: none;
  gap: 6px;
}

.mini-btn {
  padding: 6px 10px;
  border-radius: 8px;
}

.mini-btn-main {
  background: var(--warm);
}

.mini-btn-main-t {
  font-size: 12px;
  font-weight: 500;
  color: #ffffff;
}

.mini-btn-soft {
  background: var(--warm-soft);
  border: 1px solid var(--warm-line);
}

.mini-btn-soft-t {
  font-size: 12px;
  font-weight: 500;
  color: #b05526;
}

.stat-grid {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}

.stat-tile {
  flex: 1;
  padding: 10px 6px;
  text-align: center;
  border-radius: 10px;
  background: #fdfbf8;
  border: 1px solid var(--line);
}

.stat-val {
  display: block;
  font-family: var(--serif);
  font-size: 17px;
  font-weight: 600;
  color: var(--ink);
  line-height: 1.3;
}

.stat-lbl {
  display: block;
  margin-top: 2px;
  font-size: 11px;
  color: var(--ink-3);
}

.invitees-toggle {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px dashed var(--line);
}

.li-col {
  flex-direction: column;
  gap: 0;
}

.invitees {
  margin-top: 8px;
  padding-top: 6px;
  border-top: 1px dashed var(--line);
}

.invitee-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 0;
}

.invitee-name {
  font-size: 13px;
  color: var(--ink);
}

.invitee-time {
  font-size: 11.5px;
  color: var(--ink-3);
}

.faq-q {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  min-height: 30px;
}

.faq-q-text {
  font-size: 13.5px;
  color: var(--ink);
}

.faq-sign {
  font-size: 15px;
  color: #c96434;
  transition: transform 0.25s;
}

.faq-sign-open {
  transform: rotate(45deg);
}

.faq-a {
  width: 100%;
  padding-top: 4px;
  font-size: 12.5px;
  line-height: 1.85;
  color: var(--ink-2);
}

.li-link .li-t {
  color: #b05526;
}
</style>
