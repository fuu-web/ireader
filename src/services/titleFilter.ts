// 作品名通用过滤：把「括号段」从书名里剥掉，只影响显示，不改库里的 title。
// 典型场景：[汉化组](C107)[作品名(限定版)]副标题 → 副标题
//
// 为什么要留着原文：书名是搜索、排序、去重的依据，动它就不可逆；
// 这里只做渲染层的一次字符串变换，所有设置开关都能随时反悔。

import { computed } from 'vue'
import { DEFAULT_TITLE_FILTER, normalizeTitleFilter, type TitleFilterRules } from '../../shared/types'
import { useSettingsStore } from '../stores/settings'

/**
 * 三类括号的正则。
 * 圆括号同时覆盖半角 () 与全角（），中日文书名里两种都常见。
 */
const PATTERNS: Record<keyof TitleFilterRules, string> = {
  square: '\\[[^\\[\\]]*\\]',
  paren: '[(（][^()（）]*[)）]',
  lenticular: '【[^【】]*】',
}

const RULE_KEYS = Object.keys(PATTERNS) as (keyof TitleFilterRules)[]

/** 去掉首尾残留的分隔符：括号段被拿掉后常留下「- 」「·」「：」这类空挂的连接符 */
const EDGE_JUNK = /^[\s\-–—_·・:：,，.。~～|/+]+|[\s\-–—_·・:：,，.。~～|/+]+$/g

/**
 * 按规则剥掉括号段。
 * 剥完为空、或只剩一两个字符（说明整条书名几乎都在括号里）时回退原文——
 * 显示一个空标题比显示未过滤的书名糟糕得多。
 */
export function stripBracketSegments(
  title: string,
  rules: TitleFilterRules = DEFAULT_TITLE_FILTER
): string {
  const source = title.trim()
  if (!source) return title

  const active = RULE_KEYS.filter((k) => rules[k])
  if (!active.length) return source

  const re = new RegExp(active.map((k) => PATTERNS[k]).join('|'), 'g')
  const stripped = source
    .replace(re, ' ')
    .replace(/\s+/g, ' ')
    .replace(EDGE_JUNK, '')
    .trim()

  if (stripped.length < 2) return source
  return stripped
}

/**
 * 组件里用的显示书名：跟随设置实时变化。
 * 用法：`const displayTitle = useDisplayTitle()` → 模板里 `{{ displayTitle(book.title) }}`
 */
export function useDisplayTitle(): (title: string) => string {
  const store = useSettingsStore()
  const rules = computed(() => normalizeTitleFilter(store.settings.titleFilter))
  return (title: string) => stripBracketSegments(title, rules.value)
}
