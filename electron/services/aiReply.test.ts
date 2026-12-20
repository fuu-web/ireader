import { describe, expect, it } from 'vitest'
import {
  MAX_TEXT_LEN,
  buildTranslatePrompt,
  buildPageTranslatePrompt,
  extractPageReply,
  MAX_PAGE_BLOCKS,
  DEFAULT_FONT_RATIO,
  clampFontRatio,
  extractReply,
} from './aiReply'

describe('extractReply 模型响应解析', () => {
  it('标准 JSON 直接取 text 与 fontRatio', () => {
    expect(extractReply('{"text":"你好","fontRatio":0.05}')).toEqual({ text: '你好', fontRatio: 0.05 })
  })

  it('```json 围栏可解析', () => {
    const content = '```json\n{"text":"闭嘴","fontRatio":0.07}\n```'
    expect(extractReply(content)).toEqual({ text: '闭嘴', fontRatio: 0.07 })
  })

  it('前后夹杂说明文字时取第一个 { 到最后一个 }', () => {
    const content = '好的，结果如下：{"text":"快跑","fontRatio":0.04} 希望对你有帮助'
    expect(extractReply(content)).toEqual({ text: '快跑', fontRatio: 0.04 })
  })

  it('空 text 视为未识别到文字，不抛错', () => {
    expect(extractReply('{"text":"","fontRatio":0.06}')).toEqual({ text: '', fontRatio: 0.06 })
  })

  it('缺失 text 时回退空串（交由渲染层显示兜底文案）', () => {
    expect(extractReply('{"fontRatio":0.06}').text).toBe('')
  })

  it('fontRatio 缺失或非数时回退默认 0.06', () => {
    expect(extractReply('{"text":"a"}').fontRatio).toBe(0.06)
    expect(extractReply('{"text":"a","fontRatio":"abc"}').fontRatio).toBe(0.06)
  })

  it('超长文本截断到 MAX_TEXT_LEN', () => {
    const long = 'あ'.repeat(MAX_TEXT_LEN + 50)
    expect(extractReply(`{"text":"${long}"}`).text).toHaveLength(MAX_TEXT_LEN)
  })

  it('无 JSON 时抛 AI_REQUEST_FAILED', () => {
    expect(() => extractReply('抱歉，我无法识别这张图片')).toThrowError()
    try {
      extractReply('抱歉，我无法识别这张图片')
    } catch (e) {
      expect((e as { code: string }).code).toBe('AI_REQUEST_FAILED')
    }
  })

  it('JSON 不合法时抛 AI_REQUEST_FAILED', () => {
    expect(() => extractReply('{text: 坏掉的}')).toThrowError()
  })

  it('模型直接回纯文本（未包 JSON）时当译文收入', () => {
    expect(extractReply('闭嘴')).toEqual({ text: '闭嘴', fontRatio: 0.06 })
  })

  it('拒绝语不被当作译文', () => {
    expect(() => extractReply('抱歉，我无法识别这张图片')).toThrowError()
  })

  it('被截断的 JSON 用正则抢救 text 与 fontRatio', () => {
    expect(extractReply('{"text":"快跑","fontRatio":0.08,"x":')).toEqual({
      text: '快跑',
      fontRatio: 0.08,
    })
    // 比例被截断成 0.0：按非法值回退默认
    expect(extractReply('{"text":"快跑","fontRatio":0.0')).toEqual({ text: '快跑', fontRatio: 0.06 })
  })

  it('尾随逗号等非法 JSON 也能抢救', () => {
    expect(extractReply('{"text":"闭嘴","fontRatio":0.05,}')).toEqual({
      text: '闭嘴',
      fontRatio: 0.05,
    })
  })

  it('译文内含转义引号时按 JSON 解码', () => {
    expect(extractReply('{"text":"他说\\"快跑\\"","fontRatio":0.04}')).toEqual({
      text: '他说"快跑"',
      fontRatio: 0.04,
    })
  })

  it('空内容与超长纯文本仍抛错', () => {
    expect(() => extractReply('')).toThrowError()
    expect(() => extractReply('あ'.repeat(201))).toThrowError()
  })
})

describe('clampFontRatio 字号比例归一', () => {
  it('缺失与非法值回退默认', () => {
    expect(clampFontRatio(undefined)).toBe(0.06)
    expect(clampFontRatio(null)).toBe(0.06)
    expect(clampFontRatio(Number.NaN)).toBe(0.06)
  })

  it('越界值夹取到上下限', () => {
    expect(clampFontRatio(0.001)).toBe(0.02)
    expect(clampFontRatio(0.9)).toBe(0.15)
  })

  it('区间内数值原样返回', () => {
    expect(clampFontRatio(0.1)).toBe(0.1)
  })

  it('字符串数字可解析', () => {
    expect(clampFontRatio('0.08')).toBe(0.08)
  })
})

describe('buildTranslatePrompt 提示词', () => {
  it('包含书名与目标语言', () => {
    const prompt = buildTranslatePrompt({ bookTitle: '海贼王', targetLang: 'zh-CN' })
    expect(prompt).toContain('《海贼王》')
    expect(prompt).toContain('简体中文')
  })

  it('英文目标语言写入对应语种名', () => {
    expect(buildTranslatePrompt({ bookTitle: 'ONE PIECE', targetLang: 'en' })).toContain('英文')
  })

  it('强制 JSON 与 fontRatio 输出口径', () => {
    const prompt = buildTranslatePrompt({ bookTitle: 'X', targetLang: 'ja' })
    expect(prompt).toContain('JSON')
    expect(prompt).toContain('fontRatio')
    expect(prompt).toContain('"text"')
  })

  it('书名换行与首尾空白被收敛，空书名回退占位', () => {
    expect(buildTranslatePrompt({ bookTitle: '  甲\n乙  ', targetLang: 'zh-CN' })).toContain('《甲 乙》')
    expect(buildTranslatePrompt({ bookTitle: '   ', targetLang: 'zh-CN' })).toContain('《未命名作品》')
  })

  it('超长书名截断，不把整段正文带进提示词', () => {
    const prompt = buildTranslatePrompt({ bookTitle: 'あ'.repeat(300), targetLang: 'zh-CN' })
    expect(prompt).not.toContain('あ'.repeat(121))
  })
})

describe('可编辑提示词模板', () => {
  it('自定义单框模板替换 {{title}} / {{lang}}', () => {
    const prompt = buildTranslatePrompt({
      bookTitle: '  海贼王\n',
      targetLang: 'en',
      template: 'T:{{title}} L:{{lang}}',
    })
    expect(prompt).toBe('T:海贼王 L:英文')
  })

  it('书名包含占位符文本不会被二次替换', () => {
    const prompt = buildTranslatePrompt({
      bookTitle: 'A{{lang}}B',
      targetLang: 'zh-CN',
      template: '{{title}} / {{lang}}',
    })
    expect(prompt).toBe('A{{lang}}B / 简体中文')
  })

  it('空白模板回落默认模板', () => {
    const prompt = buildTranslatePrompt({ bookTitle: 'X', targetLang: 'zh-CN', template: '   ' })
    expect(prompt).toContain('漫画翻译助手')
    expect(prompt).toContain('《X》')
    expect(prompt).toContain('简体中文')
  })

  it('自定义整页模板同样替换占位符，默认模板包含位置与 JSON 口径', () => {
    expect(
      buildPageTranslatePrompt({ bookTitle: 'X', targetLang: 'ja', template: '整页 {{title}} {{lang}}' })
    ).toBe('整页 X 日文')
    const fallback = buildPageTranslatePrompt({ bookTitle: 'X', targetLang: 'zh-CN' })
    expect(fallback).toContain('《X》')
    expect(fallback).toContain('JSON')
    expect(fallback).toContain('fontRatio')
    expect(fallback).toContain('"blocks"')
  })
})

describe('extractPageReply 整页批量解析', () => {
  it('正常 JSON：取回全部块并按给顺序保留', () => {
    const blocks = extractPageReply(
      '{"blocks":[{"x":0.6,"y":0.1,"w":0.3,"h":0.1,"text":"甲","fontRatio":0.05},' +
        '{"x":0.2,"y":0.7,"w":0.2,"h":0.08,"text":"乙","fontRatio":0.04}]}'
    )
    expect(blocks).toHaveLength(2)
    expect(blocks[0]).toMatchObject({ x: 0.6, y: 0.1, text: '甲' })
    expect(blocks[1]).toMatchObject({ text: '乙' })
  })

  it('剥掉 Markdown 代码块包裹', () => {
    const blocks = extractPageReply(
      '```json\n{"blocks":[{"x":0.1,"y":0.1,"w":0.2,"h":0.2,"text":"hi"}]}\n```'
    )
    expect(blocks).toHaveLength(1)
  })

  it('坐标越界被夹取而不是整块丢弃', () => {
    const blocks = extractPageReply(
      '{"blocks":[{"x":0.9,"y":1.02,"w":0.5,"h":0.2,"text":"越界"}]}'
    )
    expect(blocks).toHaveLength(1)
    // x=0.9 时 w 最多 0.1；y 被夹到 1，h 被夹到最小正数
    expect(blocks[0].w).toBeCloseTo(0.1, 5)
    expect(blocks[0].y).toBe(1)
  })

  it('文本为空的块被丢弃', () => {
    const blocks = extractPageReply(
      '{"blocks":[{"x":0.1,"y":0.1,"w":0.2,"h":0.2,"text":"   "},{"x":0.3,"y":0.3,"w":0.2,"h":0.2,"text":"有字"}]}'
    )
    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toBe('有字')
  })

  it('缺字段的块被丢弃，不影响其余块', () => {
    const blocks = extractPageReply(
      '{"blocks":[{"x":0.1,"text":"缺 y"},{"x":0.2,"y":0.2,"w":0.1,"h":0.1,"text":"完整"}]}'
    )
    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toBe('完整')
  })

  it('空 blocks 返回空数组（整页无字是合法结果）', () => {
    expect(extractPageReply('{"blocks":[]}')).toEqual([])
  })

  it('整体 JSON 被截断时从残片里抢救出完整的块', () => {
    const truncated =
      '{"blocks":[{"x":0.1,"y":0.1,"w":0.2,"h":0.1,"text":"第一"},' +
      '{"x":0.5,"y":0.4,"w":0.2,"h":0.1,"text":"第二"},{"x":0.7'
    const blocks = extractPageReply(truncated)
    expect(blocks.map((b) => b.text)).toEqual(['第一', '第二'])
  })

  it('完全无 JSON 时返回空数组', () => {
    expect(extractPageReply('抱歉，我无法识别这张图片。')).toEqual([])
  })

  it('块数超上限时截断', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({
      x: 0.01 * (i % 10),
      y: 0.01 * (i % 10),
      w: 0.05,
      h: 0.05,
      text: `t${i}`,
    }))
    const blocks = extractPageReply(JSON.stringify({ blocks: many }))
    expect(blocks).toHaveLength(MAX_PAGE_BLOCKS)
  })

  it('fontRatio 缺失或非法时回落默认值', () => {
    const blocks = extractPageReply(
      '{"blocks":[{"x":0.1,"y":0.1,"w":0.2,"h":0.2,"text":"x","fontRatio":"abc"}]}'
    )
    expect(blocks[0].fontRatio).toBe(DEFAULT_FONT_RATIO)
  })
})
