import { describe, expect, it } from 'vitest'
import { DEFAULT_TITLE_FILTER, normalizeTitleFilter } from '../../shared/types'
import { stripBracketSegments } from './titleFilter'

const ALL = DEFAULT_TITLE_FILTER
const NONE = { square: false, paren: false, lenticular: false }

describe('stripBracketSegments', () => {
  it('全关时原样返回', () => {
    expect(stripBracketSegments('[汉化组]作品名', NONE)).toBe('[汉化组]作品名')
  })

  it('方括号：连括号带内容一起去掉', () => {
    expect(stripBracketSegments('[汉化组][C107]作品名', ALL)).toBe('作品名')
  })

  it('圆括号覆盖半角与全角', () => {
    expect(stripBracketSegments('作品名(C107)', ALL)).toBe('作品名')
    expect(stripBracketSegments('作品名（上）', ALL)).toBe('作品名')
  })

  it('方头括号', () => {
    expect(stripBracketSegments('【完】作品名', ALL)).toBe('作品名')
  })

  it('只关掉其中一类时，其他括号保留', () => {
    const onlySquare = { square: true, paren: false, lenticular: false }
    expect(stripBracketSegments('[组](C107)作品名', onlySquare)).toBe('(C107)作品名')
  })

  it('剥掉后残留的首尾连接符一并清掉', () => {
    expect(stripBracketSegments('[汉化组] - 作品名', ALL)).toBe('作品名')
    expect(stripBracketSegments('作品名 ·【完】', ALL)).toBe('作品名')
  })

  it('真实长书名：保留正文，去掉两段括号', () => {
    const raw = '[禁漫漢化組](C107)[ぐらんでサイズ(ぐらんで)]生體ぴっちりスーツ研究室'
    expect(stripBracketSegments(raw, ALL)).toBe('生體ぴっちりスーツ研究室')
  })

  it('整条书名都在括号里时回退原文（不显示空标题）', () => {
    expect(stripBracketSegments('[汉化组]', ALL)).toBe('[汉化组]')
  })

  it('剥完只剩一个字也回退原文', () => {
    expect(stripBracketSegments('[汉化组]上', ALL)).toBe('[汉化组]上')
  })

  it('空串与纯空白不炸', () => {
    expect(stripBracketSegments('', ALL)).toBe('')
    expect(stripBracketSegments('   ', ALL)).toBe('   ')
  })

  it('括号内嵌套括号不会吃掉正文', () => {
    expect(stripBracketSegments('作品名[作者[笔名]]', ALL)).toContain('作品名')
  })
})

describe('normalizeTitleFilter', () => {
  it('缺字段回退默认值', () => {
    expect(normalizeTitleFilter(null)).toEqual(DEFAULT_TITLE_FILTER)
    expect(normalizeTitleFilter({})).toEqual(DEFAULT_TITLE_FILTER)
  })

  it('非布尔脏值按默认处理，合法值保留', () => {
    expect(normalizeTitleFilter({ square: false, paren: 'yes', lenticular: 0 })).toEqual({
      square: false,
      paren: true,
      lenticular: true,
    })
  })
})
