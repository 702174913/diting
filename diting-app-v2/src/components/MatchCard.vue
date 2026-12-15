<script setup lang="ts">
/** 问题清单条目：按完整对话句展示命中原文（命中片段高亮）、规则与法条。 */
import { computed } from 'vue'
import RuleList from '@/components/RuleList.vue'
import type { MatchItem } from '@/types/api'

const props = defineProps<{ match: MatchItem }>()

function formatSpeakerLabel(speaker: string): string {
  if (props.match.label) {
    return props.match.label
  }
  if (props.match.source === 'IMAGE') {
    return '图片识别文字'
  }
  return `说话人 ${speaker || '未知'}`
}

function highlightParts(content: string, hitTexts: string[]): { text: string, hit: boolean }[] {
  const ranges: { start: number, end: number }[] = []
  for (const hit of hitTexts) {
    if (!hit) {
      continue
    }
    let start = content.indexOf(hit)
    while (start >= 0) {
      ranges.push({ start, end: start + hit.length })
      start = content.indexOf(hit, start + hit.length)
    }
  }
  const merged: { start: number, end: number }[] = []
  for (const range of ranges.sort((a, b) => a.start - b.start)) {
    const previous = merged[merged.length - 1]
    if (previous && range.start <= previous.end) {
      previous.end = Math.max(previous.end, range.end)
    }
    else {
      merged.push({ ...range })
    }
  }
  if (merged.length === 0) {
    return [{ text: content, hit: false }]
  }
  const segments: { text: string, hit: boolean }[] = []
  let cursor = 0
  for (const range of merged) {
    if (range.start > cursor) {
      segments.push({ text: content.slice(cursor, range.start), hit: false })
    }
    segments.push({ text: content.slice(range.start, range.end), hit: true })
    cursor = range.end
  }
  if (cursor < content.length) {
    segments.push({ text: content.slice(cursor), hit: false })
  }
  return segments
}

const displayQuotes = computed(() => {
  const quotes = props.match.quotes
  if (quotes && quotes.length > 0) {
    return quotes.map(quote => ({
      label: formatSpeakerLabel(quote.speaker),
      parts: highlightParts(quote.text, props.match.hitTexts),
    }))
  }
  return [{
    label: formatSpeakerLabel(props.match.speaker),
    parts: highlightParts(props.match.content, props.match.hitTexts),
  }]
})
</script>

<template>
  <view class="find">
    <view
      v-for="(quote, qIndex) in displayQuotes"
      :key="qIndex"
      class="quote-turn"
      :class="{ 'quote-turn-gap': qIndex > 0 }"
    >
      <text class="f-ts">{{ quote.label }}</text>
      <text class="f-q">
        <text v-for="(part, index) in quote.parts" :key="index" :class="{ 'f-hl': part.hit }">{{ part.text }}</text>
      </text>
    </view>
    <RuleList :rules="match.rules" />
  </view>
</template>

<style scoped>
.quote-turn-gap {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px dashed var(--line);
}
</style>
