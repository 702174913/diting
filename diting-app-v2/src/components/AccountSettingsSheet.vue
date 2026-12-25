<script setup lang="ts">
/**
 * 账号设置弹层：
 * - mode = 'profile'：修改昵称 / 手机号 / 邮箱（PUT /api/client/user/me）
 * - mode = 'password'：修改密码（PUT /api/client/auth/password）
 */
import { ref, watch } from 'vue'
import { changePassword, updateProfile } from '@/api/auth'
import type { UserInfo } from '@/types/api'
import { messageOf } from '@/utils/errors'
import { bindInput, validateOptionalEmail, validateOptionalPhone } from '@/utils/accountForm'
import { IS_H5 } from '@/utils/platform'

const props = defineProps<{
  visible: boolean
  mode: 'profile' | 'password'
  token: string
  userInfo: UserInfo | null
}>()

const emit = defineEmits<{
  close: []
  profileUpdated: [user: UserInfo]
  passwordChanged: []
}>()

const nickname = ref('')
const phone = ref('')
const email = ref('')
const oldPassword = ref('')
const newPassword = ref('')
const confirmPassword = ref('')
const busy = ref(false)
const errorText = ref('')
let dirty = false
/** 小程序端手机号由微信授权绑定，修改资料时不允许修改；仅 H5 端可编辑 */
const phoneEditable = IS_H5

const onNicknameInput = bindInput((v) => {
  dirty = true
  nickname.value = v
})
const onPhoneInput = bindInput((v) => {
  dirty = true
  phone.value = v
})
const onEmailInput = bindInput((v) => {
  dirty = true
  email.value = v
})
const onOldPasswordInput = bindInput(v => (oldPassword.value = v))
const onNewPasswordInput = bindInput(v => (newPassword.value = v))
const onConfirmPasswordInput = bindInput(v => (confirmPassword.value = v))

function close() {
  if (busy.value) {
    return
  }
  emit('close')
}

watch(() => [props.visible, props.mode] as const, ([open]) => {
  if (!open) {
    return
  }
  dirty = false
  errorText.value = ''
  if (props.mode === 'profile') {
    nickname.value = props.userInfo?.nickname ?? ''
    phone.value = props.userInfo?.phone ?? ''
    email.value = props.userInfo?.email ?? ''
  }
  else {
    oldPassword.value = ''
    newPassword.value = ''
    confirmPassword.value = ''
  }
})

watch(() => props.userInfo, (info) => {
  if (!props.visible || props.mode !== 'profile' || dirty || !info) {
    return
  }
  nickname.value = info.nickname ?? ''
  phone.value = info.phone ?? ''
  email.value = info.email ?? ''
})

async function submitProfile() {
  if (busy.value || !props.token) {
    return
  }
  const nick = nickname.value.trim()
  const phoneVal = phone.value.trim()
  const emailVal = email.value.trim()
  if (nick.length > 32) {
    errorText.value = '昵称不能超过 32 个字符'
    return
  }
  const contactError = (phoneEditable && validateOptionalPhone(phoneVal)) || validateOptionalEmail(emailVal)
  if (contactError) {
    errorText.value = contactError
    return
  }
  busy.value = true
  errorText.value = ''
  try {
    const updated = await updateProfile(props.token, {
      nickname: nick,
      ...(phoneEditable ? { phone: phoneVal } : {}),
      email: emailVal,
    })
    dirty = false
    if (props.visible) {
      emit('profileUpdated', updated)
    }
  }
  catch (error) {
    errorText.value = messageOf(error)
  }
  finally {
    busy.value = false
  }
}

async function submitPassword() {
  if (busy.value || !props.token) {
    return
  }
  if (!oldPassword.value || !newPassword.value) {
    errorText.value = '请填写原密码和新密码'
    return
  }
  if (newPassword.value.length < 6 || newPassword.value.length > 64) {
    errorText.value = '新密码需 6–64 位'
    return
  }
  if (newPassword.value !== confirmPassword.value) {
    errorText.value = '两次输入的新密码不一致'
    return
  }
  busy.value = true
  errorText.value = ''
  try {
    await changePassword(props.token, oldPassword.value, newPassword.value)
    oldPassword.value = ''
    newPassword.value = ''
    confirmPassword.value = ''
    if (props.visible) {
      emit('passwordChanged')
    }
  }
  catch (error) {
    errorText.value = messageOf(error)
  }
  finally {
    busy.value = false
  }
}

function submit() {
  if (props.mode === 'profile') {
    void submitProfile()
  }
  else {
    void submitPassword()
  }
}
</script>

<template>
  <view v-if="visible" class="mask">
    <view class="backdrop" @click="close" @touchmove.stop.prevent />
    <view class="sheet" @click.stop>
      <view class="head" @touchmove.stop.prevent>
        <text class="title">
          {{ mode === 'profile' ? '修改个人资料' : '修改密码' }}
        </text>
        <text class="close" role="button" tabindex="0" @click="close">
          关闭
        </text>
      </view>

      <scroll-view scroll-y class="body">
        <template v-if="mode === 'profile'">
          <text class="label">
            昵称
          </text>
          <input
            v-model="nickname"
            class="input"
            type="text"
            maxlength="32"
            cursor-spacing="24"
            placeholder="想被怎么称呼"
            @input="onNicknameInput"
          >
          <text class="label">
            {{ phoneEditable ? '手机号（选填）' : '手机号' }}
          </text>
          <input
            v-model="phone"
            class="input"
            :class="{ 'input-disabled': !phoneEditable }"
            type="text"
            maxlength="11"
            cursor-spacing="24"
            :disabled="!phoneEditable"
            :placeholder="phoneEditable ? '11 位手机号，可留空' : '小程序端不支持修改手机号'"
            @input="onPhoneInput"
          >
          <text class="label">
            邮箱（选填）
          </text>
          <input
            v-model="email"
            class="input"
            type="text"
            maxlength="100"
            cursor-spacing="24"
            placeholder="常用邮箱，可留空"
            @input="onEmailInput"
          >
        </template>

        <template v-else>
          <text class="label">
            原密码
          </text>
          <input
            v-model="oldPassword"
            class="input"
            type="password"
            password
            maxlength="64"
            cursor-spacing="24"
            placeholder="输入当前密码"
            @input="onOldPasswordInput"
          >
          <text class="label">
            新密码（6–64 位）
          </text>
          <input
            v-model="newPassword"
            class="input"
            type="password"
            password
            maxlength="64"
            cursor-spacing="24"
            placeholder="输入新密码"
            @input="onNewPasswordInput"
          >
          <text class="label">
            确认新密码
          </text>
          <input
            v-model="confirmPassword"
            class="input"
            type="password"
            password
            maxlength="64"
            cursor-spacing="24"
            placeholder="再次输入新密码"
            @input="onConfirmPasswordInput"
            @confirm="submit"
          >
        </template>

        <text v-if="errorText" class="err">
          {{ errorText }}
        </text>
      </scroll-view>

      <view class="foot" @touchmove.stop.prevent>
        <button class="btn btn-main btn-block submit-btn" :disabled="busy" @click="submit">
          {{ busy ? '提交中…' : mode === 'profile' ? '保存资料' : '确认修改密码' }}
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
  display: flex;
  flex-direction: column;
  width: 100%;
  max-height: 82vh;
  overflow: hidden;
  padding: 20px 22px calc(24px + var(--window-bottom, 0px));
  background: var(--card);
  border-radius: var(--r-lg) var(--r-lg) 0 0;
}

.body {
  flex: 1;
  min-height: 0;
  max-height: 54vh;
  width: 100%;
}

.foot {
  flex-shrink: 0;
  padding-top: 14px;
}

.head {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14px;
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

.label {
  display: block;
  margin: 10px 0 6px;
  font-size: 13px;
  color: var(--ink-2);
}

.input {
  box-sizing: border-box;
  width: 100%;
  height: 44px;
  padding: 0 12px;
  font-size: 15px;
  color: var(--ink);
  background: #fdfbf8;
  border: 1px solid var(--line);
  border-radius: 10px;
}

.input-disabled {
  color: var(--ink-3);
  background: #f4f1ec;
}

.err {
  display: block;
  margin-top: 10px;
  font-size: 12.5px;
  color: #c23b22;
}

.submit-btn {
  margin-top: 4px;
}
</style>
