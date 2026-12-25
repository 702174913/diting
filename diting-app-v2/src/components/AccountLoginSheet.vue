<script setup lang="ts">
/**
 * H5 账号入口：账号密码登录/注册，注册须显式阅读协议并勾选同意，不存储密码。
 * 微信小程序不展示登录页，走 store.ensureLogin() 静默微信登录。
 */
import { onMounted, ref } from 'vue'
import { fetchAgreementVersions, fetchAgreements } from '@/api/agreement'
import type { AgreementItem } from '@/api/agreement'
import { loginByPassword, registerAccount } from '@/api/auth'
import { useUserStore } from '@/stores/user'
import { messageOf } from '@/utils/errors'
import { getInviteCode } from '@/utils/referral'
import { bindInput, validateOptionalEmail, validateOptionalPhone } from '@/utils/accountForm'

const props = defineProps<{
  visible: boolean
  purpose?: string
  standalone?: boolean
  skippable?: boolean
}>()
const emit = defineEmits<{
  close: []
  success: []
  skip: []
}>()

const userStore = useUserStore()
const registering = ref(false)
const nickname = ref('')
const phone = ref('')
const email = ref('')
const inviteCode = ref(getInviteCode() ?? '')
const username = ref('')
const password = ref('')
const busy = ref(false)
const errorText = ref('')
const agreed = ref(false)
const agreementList = ref<AgreementItem[]>([])
const seenVersions = ref<Record<string, string>>({})
const agreementsLoading = ref(false)
const agreementsError = ref(false)

onMounted(() => {
  if (registering.value) {
    void loadAgreements()
  }
})

function resetTransientFields() {
  username.value = ''
  password.value = ''
  nickname.value = ''
  phone.value = ''
  email.value = ''
  inviteCode.value = getInviteCode() ?? ''
  agreed.value = false
  errorText.value = ''
  registering.value = false
}

function close() {
  if (busy.value || props.standalone) {
    return
  }
  resetTransientFields()
  emit('close')
}

function toggleMode() {
  registering.value = !registering.value
  password.value = ''
  errorText.value = ''
  if (registering.value && !inviteCode.value) {
    inviteCode.value = getInviteCode() ?? ''
  }
  if (registering.value && agreementList.value.length === 0 && !agreementsLoading.value) {
    loadAgreements()
  }
}

/** 注册前展示协议清单与版本快照；前端未加载完整时不允许勾选。 */
async function loadAgreements() {
  agreementsLoading.value = true
  agreementsError.value = false
  errorText.value = ''
  try {
    const [list, versions] = await Promise.all([fetchAgreements(), fetchAgreementVersions()])
    agreementList.value = list
    seenVersions.value = versions
    agreementsError.value = list.length === 0 || Object.keys(versions).length !== list.length
  }
  catch (error) {
    agreementsError.value = true
    errorText.value = messageOf(error)
  }
  finally {
    agreementsLoading.value = false
  }
}

function toggleAgreement() {
  // 数量以接口下发的清单为准：后端增删协议后这里不该再写死 4
  if (!agreementsLoading.value && agreementList.value.length > 0
    && Object.keys(seenVersions.value).length === agreementList.value.length) {
    agreed.value = !agreed.value
  }
}

function openAgreement(key: string) {
  uni.navigateTo({ url: `/pages/agreement/index?key=${encodeURIComponent(key)}` })
}

const onNicknameInput = bindInput(value => (nickname.value = value))
const onPhoneInput = bindInput(value => (phone.value = value))
const onEmailInput = bindInput(value => (email.value = value))
const onInviteCodeInput = bindInput(value => (inviteCode.value = value))
const onUsernameInput = bindInput(value => (username.value = value))
const onPasswordInput = bindInput(value => (password.value = value))

function currentInput(selector: string, fallback: string): string {
  // H5 自动填充及快速点击可能晚于 uni-input 的 v-model 事件；提交时以实际输入框为准。
  // #ifdef H5
  const input = document.querySelector<HTMLInputElement>(`.auth-sheet ${selector} input, .auth-sheet input${selector}`)
  if (input) {
    return input.value
  }
  // #endif
  return fallback
}

async function submit() {
  if (busy.value || !props.visible) {
    return
  }
  const name = currentInput('.auth-input-username', username.value).trim()
  const secret = currentInput('.auth-input-password', password.value)
  const displayName = registering.value ? currentInput('.auth-input-nickname', nickname.value).trim() : ''
  const phoneVal = registering.value ? currentInput('.auth-input-phone', phone.value).trim() : ''
  const emailVal = registering.value ? currentInput('.auth-input-email', email.value).trim() : ''
  const inviteVal = registering.value ? currentInput('.auth-input-invite', inviteCode.value).trim() : ''
  if (!name || !secret) {
    errorText.value = '请填写账号和密码'
    return
  }
  if (registering.value
    && (name.length < 3 || name.length > 32 || !/^\w+$/.test(name)
      || secret.length < 6 || secret.length > 64)) {
    errorText.value = '账号需 3–32 位字母、数字或下划线；密码需 6–64 位'
    return
  }
  const contactError = registering.value
    ? (validateOptionalPhone(phoneVal) || validateOptionalEmail(emailVal))
    : null
  if (contactError) {
    errorText.value = contactError
    return
  }
  if (registering.value && !agreed.value) {
    errorText.value = '请先阅读并勾选同意用户协议'
    return
  }
  busy.value = true
  errorText.value = ''
  try {
    // 注册必须带协议阅读记录；注册成功即用同一组凭据登录
    const result = registering.value
      ? await registerAccount(name, secret, agreed.value, seenVersions.value, displayName, {
        phone: phoneVal,
        email: emailVal,
        inviteCode: inviteVal,
      })
      : await loginByPassword(name, secret)
    userStore.setLogin(result.token, result.userInfo)
    if (props.standalone) {
      password.value = ''
      nickname.value = ''
      phone.value = ''
      email.value = ''
      inviteCode.value = ''
    }
    else {
      resetTransientFields()
    }
    emit('success')
  }
  catch (error) {
    errorText.value = messageOf(error)
  }
  finally {
    busy.value = false
  }
}
</script>

<template>
  <view v-if="visible" class="auth-mask" :class="{ 'auth-page': standalone }">
    <view v-if="!standalone" class="auth-backdrop" @click="close" @touchmove.stop.prevent />
    <view class="auth-sheet" @click.stop>
      <view v-if="!standalone" class="auth-head" @touchmove.stop.prevent>
        <text class="auth-kicker">
          递听 · 你的记录
        </text>
        <text class="auth-close" role="button" tabindex="0" @click="close">
          关闭
        </text>
      </view>
      <view v-else class="auth-head">
        <text class="auth-kicker">
          递听 · 你的记录
        </text>
      </view>
      <scroll-view :scroll-y="!standalone" class="auth-body">
        <text class="auth-title">
          {{ registering ? '先建一个账号' : '接着听，接着记' }}
        </text>
        <text class="auth-desc">
          {{ purpose || '登录后，只有你能看见自己的记录。' }}
        </text>

        <view class="auth-form">
          <text v-if="registering" class="auth-label">
            昵称（选填）
          </text>
          <input
            v-if="registering"
            v-model="nickname"
            class="auth-input auth-input-nickname"
            type="text"
            maxlength="32"
            cursor-spacing="24"
            placeholder="想被怎么称呼"
            @input="onNicknameInput"
          >
          <text class="auth-label">
            账号
          </text>
          <input
            v-model="username"
            class="auth-input auth-input-username"
            type="text"
            maxlength="32"
            cursor-spacing="24"
            autocomplete="username"
            placeholder="输入你的账号"
            @input="onUsernameInput"
          >
          <text class="auth-label">
            密码
          </text>
          <input
            v-model="password"
            class="auth-input auth-input-password"
            type="password"
            password
            maxlength="64"
            cursor-spacing="24"
            :autocomplete="registering ? 'new-password' : 'current-password'"
            placeholder="输入密码"
            @input="onPasswordInput"
            @confirm="submit"
          >
          <text v-if="registering" class="auth-label">
            手机号（选填）
          </text>
          <input
            v-if="registering"
            v-model="phone"
            class="auth-input auth-input-phone"
            type="text"
            maxlength="11"
            cursor-spacing="24"
            placeholder="11 位手机号，可不填"
            @input="onPhoneInput"
          >
          <text v-if="registering" class="auth-label">
            邮箱（选填）
          </text>
          <input
            v-if="registering"
            v-model="email"
            class="auth-input auth-input-email"
            type="text"
            maxlength="100"
            cursor-spacing="24"
            placeholder="常用邮箱，可不填"
            @input="onEmailInput"
          >
          <text v-if="registering" class="auth-label">
            邀请码（选填）
          </text>
          <input
            v-if="registering"
            v-model="inviteCode"
            class="auth-input auth-input-invite"
            type="text"
            maxlength="32"
            cursor-spacing="24"
            placeholder="好友分享的邀请码，可不填"
            @input="onInviteCodeInput"
          >
          <text v-if="errorText" class="auth-error" role="alert">
            {{ errorText }}
          </text>
          <view v-if="registering" class="auth-consent">
            <view
              class="auth-check-hit"
              role="checkbox"
              :aria-checked="agreed"
              :aria-disabled="agreementsLoading || agreementList.length === 0 || Object.keys(seenVersions).length !== agreementList.length"
              tabindex="0"
              @click="toggleAgreement"
            >
              <view
                class="auth-checkbox"
                :class="{
                  checked: agreed,
                  disabled: agreementsLoading || agreementList.length === 0 || Object.keys(seenVersions).length !== agreementList.length,
                }"
              >
                <text v-if="agreed" class="auth-checkmark">
                  ✓
                </text>
              </view>
            </view>
            <text class="auth-consent-text">
              我已阅读并同意
              <template v-for="(item, index) in agreementList" :key="item.key">
                <text class="auth-link" @click="openAgreement(item.key)">
                  《{{ item.title }}》
                </text>
                <text v-if="index < agreementList.length - 1">
                  、
                </text>
              </template>
              <text v-if="agreementList.length === 0 && !agreementsError">
                用户协议（正在载入…）
              </text>
              <text
                v-if="agreementsError && !agreementsLoading"
                class="auth-link auth-retry"
                role="button"
                tabindex="0"
                @click="loadAgreements"
              >
                重新加载协议
              </text>
            </text>
          </view>
          <button class="btn btn-main btn-block auth-submit" :disabled="busy" @click="submit">
            {{ busy ? '请稍候…' : registering ? '注册并登录' : '账号密码登录' }}
          </button>
          <button class="auth-switch" :disabled="busy" @click="toggleMode">
            {{ registering ? '已有账号？去登录' : '还没有账号？先注册' }}
          </button>
          <button v-if="skippable" class="auth-skip" :disabled="busy" @click="emit('skip')">
            暂不登录，先看看
          </button>
        </view>
      </scroll-view>
    </view>
  </view>
</template>

<style scoped>
.auth-mask {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: flex-end;
}

.auth-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(46, 42, 38, 0.5);
}

.auth-sheet {
  position: relative;
  z-index: 1;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 480px;
  max-height: 84vh;
  overflow: hidden;
  margin: 0 auto;
  padding: 20px 22px calc(24px + var(--window-bottom, 0px));
  border-radius: var(--r-lg) var(--r-lg) 0 0;
  background: var(--card);
}

.auth-body {
  flex: 1;
  min-height: 0;
  max-height: 62vh;
  width: 100%;
}

.auth-page {
  position: relative;
  min-height: 100vh;
  align-items: center;
  padding: 20px;
  box-sizing: border-box;
  background: var(--bg);
}

.auth-page .auth-sheet {
  max-width: 440px;
  max-height: none;
  overflow: visible;
  padding: 23px 22px max(28px, env(safe-area-inset-bottom));
  margin: auto;
  border-radius: var(--r-lg);
  box-shadow: var(--sh);
}

.auth-page .auth-body {
  flex: none;
  max-height: none;
}

.auth-head {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.auth-kicker {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 2px;
  color: var(--sage);
}

.auth-close {
  padding: 4px 0 4px 10px;
  font-size: 13px;
  color: var(--ink-3);
  cursor: pointer;
}

.auth-title {
  display: block;
  margin-top: 12px;
  font-family: var(--serif);
  font-size: 25px;
  font-weight: 600;
  color: var(--ink);
}

.auth-desc {
  display: block;
  margin-top: 4px;
  font-size: 13px;
  color: var(--ink-2);
}

.auth-form {
  margin-top: 24px;
}

.auth-label {
  display: block;
  margin: 13px 0 7px;
  font-size: 13px;
  font-weight: 600;
}

.auth-input {
  box-sizing: border-box;
  width: 100%;
  height: 48px;
  padding: 0 14px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--bg);
  color: var(--ink);
  font-size: 15px;
}

.auth-input:focus-visible,
.auth-close:focus-visible,
.auth-switch:focus-visible,
.auth-skip:focus-visible {
  outline: 2px solid var(--warm);
  outline-offset: 2px;
}

.auth-error {
  display: block;
  margin-top: 12px;
  color: #ac3c2a;
  font-size: 13px;
}

.auth-consent {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 14px;
}

.auth-check-hit {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  margin: -10px -4px -10px -10px;
  cursor: pointer;
}

.auth-checkbox {
  box-sizing: border-box;
  width: 18px;
  height: 18px;
  border: 1.5px solid var(--line-strong, #d8cfc2);
  border-radius: 4px;
  background: var(--bg);
  text-align: center;
  line-height: 16px;
}

.auth-checkbox.disabled {
  opacity: 0.45;
}

.auth-checkbox.checked {
  border-color: #a84f26;
  background: #a84f26;
}

.auth-retry {
  margin-left: 6px;
  text-decoration: underline;
}

.auth-checkmark {
  color: #fff;
  font-size: 12px;
}

.auth-consent-text {
  font-size: 12px;
  line-height: 1.7;
  color: var(--ink-2);
}

.auth-link {
  color: #a84f26;
  cursor: pointer;
}

.auth-submit {
  margin-top: 20px;
}

.auth-switch {
  display: block;
  margin: 12px auto 0;
  padding: 8px 12px;
  border: 0;
  background: transparent;
  color: #a84f26;
  font-size: 13px;
  cursor: pointer;
}

.auth-switch::after,
.auth-skip::after {
  border: 0;
}

.auth-skip {
  display: block;
  margin: 4px auto 0;
  padding: 6px 12px;
  border: 0;
  background: transparent;
  color: var(--ink-3);
  font-size: 12.5px;
  cursor: pointer;
}
</style>
