<script setup lang="ts">
import { onLoad, onShareAppMessage } from '@dcloudio/uni-app'
import { ref } from 'vue'
import AccountLoginSheet from '@/components/AccountLoginSheet.vue'
import StatusBar from '@/components/StatusBar.vue'
import type { ReturnTab } from '@/utils/h5Auth'
import { useShareContent } from '@/utils/share'

const tabs: Record<ReturnTab, string> = {
  home: '/pages/home/index',
  upload: '/pages/upload/index',
  history: '/pages/history/index',
  about: '/pages/about/index',
}
const returnTab = ref<ReturnTab>('home')
const resumePath = ref('')
const skippable = ref(false)

// #ifdef MP-WEIXIN
onShareAppMessage(useShareContent('/pages/home/index', '递听 · 那段通话，有人替你再听一遍'))
// #endif

onLoad((query) => {
  const requested = query?.returnTab
  if (typeof requested === 'string' && Object.prototype.hasOwnProperty.call(tabs, requested)) {
    returnTab.value = requested as ReturnTab
  }
  const resume = query?.resume
  // 只能回到本应用明确列出的页面，不能让 URL 参数决定任意跳转。
  if (typeof resume === 'string') {
    let decoded = ''
    try {
      decoded = decodeURIComponent(resume)
    }
    catch {
      decoded = ''
    }
    if (
      decoded === '/pages/privacy/index'
      || /^\/pages\/(?:progress\/index|report\/detail)\?id=[1-9]\d*$/.test(decoded)
    ) {
      resumePath.value = decoded
    }
  }
})

function onAccountLogin() {
  if (resumePath.value) {
    uni.redirectTo({ url: resumePath.value })
  }
  else {
    uni.switchTab({ url: tabs[returnTab.value] })
  }
}

function onSkipLogin() {
  uni.switchTab({ url: tabs[returnTab.value] })
}
</script>

<template>
  <view class="login-page">
    <StatusBar />
    <AccountLoginSheet
      :visible="true"
      :standalone="true"
      :skippable="skippable"
      purpose="登录后，继续查看你的记录和上传文件。"
      @success="onAccountLogin"
      @skip="onSkipLogin"
    />
  </view>
</template>

<style scoped>
.login-page {
  min-height: 100vh;
  background: var(--bg);
}
</style>
