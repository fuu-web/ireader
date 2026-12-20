import { beforeEach, describe, expect, it } from 'vitest'
import { clearAnchors, rememberAnchor, takeAnchor } from './returnAnchor'

describe('returnAnchor', () => {
  beforeEach(() => clearAnchors())

  it('记了就能原样取回', () => {
    rememberAnchor('home', null, '', 3000)
    expect(takeAnchor('home', null, '')).toBe(3000)
  })

  it('取过一次就清掉，第二次拿不到', () => {
    rememberAnchor('home', null, '', 5200)
    expect(takeAnchor('home', null, '')).toBe(5200)
    expect(takeAnchor('home', null, '')).toBeNull()
  })

  it('没记过就是 null，不返回 0 冒充', () => {
    expect(takeAnchor('home', null, '')).toBeNull()
  })

  it('搜索词一变就算不匹配——列表已经是另一套形态', () => {
    rememberAnchor('home', null, 'SKIN', 800)
    expect(takeAnchor('home', null, '')).toBeNull()
  })

  it('合集与主页各记一份，互不串味', () => {
    rememberAnchor('home', null, '', 1000)
    rememberAnchor('collection', 132, '', 400)
    expect(takeAnchor('collection', 132, '')).toBe(400)
    expect(takeAnchor('home', null, '')).toBe(1000)
  })

  it('不同合集的位置互不借用', () => {
    rememberAnchor('collection', 132, '', 400)
    expect(takeAnchor('collection', 139, '')).toBeNull()
  })

  it('负数归零、小数取整，写回 scrollTop 时不会出小数抖动', () => {
    rememberAnchor('home', null, '', -12)
    expect(takeAnchor('home', null, '')).toBe(0)
    rememberAnchor('home', null, '', 123.7)
    expect(takeAnchor('home', null, '')).toBe(124)
  })

  it('同一位置重复记，以最后一次为准（连看不打断）', () => {
    rememberAnchor('home', null, '', 1000)
    rememberAnchor('home', null, '', 2400)
    expect(takeAnchor('home', null, '')).toBe(2400)
  })
})
