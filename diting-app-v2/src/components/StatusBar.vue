<script setup lang="ts">
/**
 * 自定义导航栏下的状态栏占位。
 * 页面统一使用 navigationStyle: custom，由系统绘制状态栏，这里只留出高度。
 * getSystemInfoSync 已被微信标记废弃：优先用窗口信息 API，旧基础库才回退。
 */
import { ref } from 'vue'

const height = ref(0)

function readStatusBarHeight(): number {
  try {
    if (typeof uni.getWindowInfo === 'function') {
      return Number(uni.getWindowInfo().statusBarHeight ?? 0)
    }
  }
  catch {
    // 新 API 不可用时走兜底
  }
  // #ifdef MP-WEIXIN
  try {
    return Number(uni.getSystemInfoSync().statusBarHeight ?? 0)
  }
  catch {
    // 旧接口也失败时按 0 处理
  }
  // #endif
  return 0
}

height.value = readStatusBarHeight()
</script>

<template>
  <view class="status-bar" :style="{ height: `${height}px` }" />
</template>

<style scoped>
.status-bar {
  flex-shrink: 0;
  width: 100%;
}
</style>
