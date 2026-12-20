// AI 译文请求的提示词构造与响应解析
// 对应设计文档《20261102-AI框选翻译功能设计方案》§4.3 / §4.4 / §7.2
// 纯逻辑、不 import electron，便于 Vitest 直接覆盖

import type { AiPageBlock, AiTargetLang, AiTranslateResult } from '../../shared/types'
import {
  DEFAULT_PAGE_TRANSLATE_PROMPT,
  DEFAULT_TRANSLATE_PROMPT,
  renderPromptTemplate,
} from '../../shared/aiPrompts'

/** 译文最大字数：防模型失控输出撑爆 UI，超出部分直接截断 */
export const MAX_TEXT_LEN = 2000

/** 字号比例（译文行高 ÷ 图片高度）默认值与上下限 */
export const DEFAULT_FONT_RATIO = 0.06
export const MIN_FONT_RATIO = 0.02
export const MAX_FONT_RATIO = 0.15

const TARGET_LANG_NAMES: Record<AiTargetLang, string> = {
  'zh-CN': '简体中文',
  en: '英文',
  ja: '日文',
}

/** 书名进提示词前先收敛长度与换行，避免被当成额外指令 */
function sanitizeTitle(title: string): string {
  const cleaned = title.replace(/\s+/g, ' ').trim().slice(0, 120)
  return cleaned || '未命名作品'
}

/** fontRatio 归一：缺失/非数 → 默认值；越界 → 夹取到上下限 */
export function clampFontRatio(value: unknown): number {
  // 只接受数字与数字字符串：null / 布尔等会被 Number() 转成 0 而误判为合法值
  if (typeof value !== 'number' && typeof value !== 'string') return DEFAULT_FONT_RATIO
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_FONT_RATIO
  return Math.min(MAX_FONT_RATIO, Math.max(MIN_FONT_RATIO, n))
}

/**
 * 漫画翻译提示词：书名定专名、目标语言定输出语种、强制纯 JSON 输出。
 * 提示词固定中文书写（模型侧兼容性最好），目标语言另行说明。
 */
export function buildTranslatePrompt(input: {
  bookTitle: string
  targetLang: AiTargetLang
  /** 设置页保存的自定义提示词；空 / 未传时使用内置默认模板 */
  template?: string | null
}): string {
  const title = sanitizeTitle(input.bookTitle)
  const lang = TARGET_LANG_NAMES[input.targetLang] ?? TARGET_LANG_NAMES['zh-CN']
  const template =
    typeof input.template === 'string' && input.template.trim()
      ? input.template
      : DEFAULT_TRANSLATE_PROMPT
  return renderPromptTemplate(template, { title, lang })
}

/** 从非法 / 被截断的 JSON 片段里抢救 text 与 fontRatio：正则兜底，不依赖完整闭合 */
function salvageReply(json: string): AiTranslateResult | null {
  const textMatch = /"text"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(json)
  if (!textMatch) return null
  let text = textMatch[1]
  try {
    text = JSON.parse(`"${text}"`) as string
  } catch {
    // 转义不完整（多为输出被截断）：保留原始片段
  }
  const ratioMatch = /"fontRatio"\s*:\s*(-?\d*\.?\d+)/.exec(json)
  return {
    text: text.trim().slice(0, MAX_TEXT_LEN),
    fontRatio: clampFontRatio(ratioMatch ? Number(ratioMatch[1]) : undefined),
  }
}

/** 纯文本兜底：模型直接回译文（未包 JSON）时收入；拒绝语与 JSON 残片一律不认 */
function plainFallback(source: string): AiTranslateResult | null {
  const text = source.trim()
  if (!text || text.length > 200 || /[{}]/.test(text)) return null
  if (/抱歉|无法|不能|对不起|sorry|unable|cannot/i.test(text)) return null
  return { text: text.slice(0, MAX_TEXT_LEN), fontRatio: DEFAULT_FONT_RATIO }
}

/**
 * 从模型原始 content 抽取 { text, fontRatio }。
 * 容错顺序：完整 JSON → 非法/截断 JSON 正则抢救 → 纯文本译文 → 抛 AI_REQUEST_FAILED。
 * text 为空串是合法的「未识别到文字」结果，不视为错误。
 */
export function extractReply(content: string): AiTranslateResult {
  const source = String(content ?? '')
  const start = source.indexOf('{')
  if (start >= 0) {
    // 取第一个 { 到最后一个 }；无闭合括号（被截断）时一直取到结尾，交给 salvageReply
    const end = source.lastIndexOf('}')
    const json = end > start ? source.slice(start, end + 1) : source.slice(start)
    try {
      const raw = JSON.parse(json) as { text?: unknown; fontRatio?: unknown } | null
      const obj = raw && typeof raw === 'object' ? raw : {}
      const text = typeof obj.text === 'string' ? obj.text.trim().slice(0, MAX_TEXT_LEN) : ''
      return { text, fontRatio: clampFontRatio(obj.fontRatio) }
    } catch {
      const salvaged = salvageReply(json)
      if (salvaged) return salvaged
    }
  }
  const plain = plainFallback(source)
  if (plain) return plain
  throw { code: 'AI_REQUEST_FAILED', message: '模型返回内容无法解析' }
}

/** 整页翻译最多接受的文字块数：再多说明模型在乱框（也会撑爆覆盖层） */
export const MAX_PAGE_BLOCKS = 40

/**
 * 整页批量翻译提示词：与单框提示词的关键差异是「必须给出位置」。
 * 位置用相对整页的比例，是因为渲染层的译文框本来就按页盒百分比存储，
 * 直接产出 0~1 就能落库，不需要在两端来回换算像素。
 */
export function buildPageTranslatePrompt(input: {
  bookTitle: string
  targetLang: AiTargetLang
  /** 设置页保存的自定义提示词；空 / 未传时使用内置默认模板 */
  template?: string | null
}): string {
  const title = sanitizeTitle(input.bookTitle)
  const lang = TARGET_LANG_NAMES[input.targetLang] ?? TARGET_LANG_NAMES['zh-CN']
  const template =
    typeof input.template === 'string' && input.template.trim()
      ? input.template
      : DEFAULT_PAGE_TRANSLATE_PROMPT
  return renderPromptTemplate(template, { title, lang })
}

/** 单块归一：坐标夹到 0~1、去掉零面积块、文本超长截断 */
function normalizeBlock(raw: unknown): AiPageBlock | null {
  if (!raw || typeof raw !== 'object') return null
  const item = raw as Record<string, unknown>
  const text = typeof item.text === 'string' ? item.text.trim() : ''
  if (!text) return null
  const num = (value: unknown): number => {
    const n = typeof value === 'number' ? value : Number(value)
    return Number.isFinite(n) ? n : NaN
  }
  const x = num(item.x)
  const y = num(item.y)
  const w = num(item.w)
  const h = num(item.h)
  if ([x, y, w, h].some((v) => Number.isNaN(v))) return null
  // 夹取而不是丢弃：模型偶尔给 1.02 这类轻微越界，丢掉整块损失更大
  const left = Math.min(1, Math.max(0, x))
  const top = Math.min(1, Math.max(0, y))
  return {
    x: left,
    y: top,
    w: Math.min(1 - left, Math.max(0.005, w)),
    h: Math.min(1 - top, Math.max(0.005, h)),
    text: text.slice(0, MAX_TEXT_LEN),
    fontRatio: clampFontRatio(item.fontRatio),
  }
}

/**
 * 解析整页翻译响应。
 * 优先整体 JSON；整体坏掉时用正则捞出所有 `{...}` 片段逐个抢救——
 * 模型在块数较多时容易漏掉最后的 `]}`，这是最常见的失败形态。
 */
export function extractPageReply(reply: string): AiPageBlock[] {
  const source = reply.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '')

  const collect = (raw: unknown): AiPageBlock[] => {
    const list = Array.isArray(raw) ? raw : (raw as { blocks?: unknown })?.blocks
    if (!Array.isArray(list)) return []
    const blocks: AiPageBlock[] = []
    for (const item of list) {
      const block = normalizeBlock(item)
      if (block) blocks.push(block)
      if (blocks.length >= MAX_PAGE_BLOCKS) break
    }
    return blocks
  }

  try {
    const parsed = collect(JSON.parse(source))
    if (parsed.length > 0) return parsed
  } catch {
    // 落到下面的片段抢救
  }

  const salvaged: AiPageBlock[] = []
  const objectPattern = /\{[^{}]*"text"[^{}]*\}/g
  for (const match of source.matchAll(objectPattern)) {
    try {
      const block = normalizeBlock(JSON.parse(match[0]))
      if (block) salvaged.push(block)
    } catch {
      // 单个片段坏了就跳过
    }
    if (salvaged.length >= MAX_PAGE_BLOCKS) break
  }
  return salvaged
}
