// 图片型页渲染器纯函数单测：尺寸计算口径（适宽/适高/原始/DPR）与逐页地址构造

import { describe, expect, it } from 'vitest'
import { computeImagePageSize, imagePageUrl } from './imagePage'

describe('computeImagePageSize', () => {
  it('适宽：宽度精确等于目标宽，高度按比例', () => {
    const size = computeImagePageSize(1000, 2000, { targetWidth: 500 }, 1)
    expect(size.cssWidth).toBe(500)
    expect(size.cssHeight).toBe(1000)
    expect(size.pixelWidth).toBe(500)
    expect(size.pixelHeight).toBe(1000)
  })

  it('适高：高度精确等于目标高，宽度按比例', () => {
    const size = computeImagePageSize(1000, 2000, { targetHeight: 800 }, 1)
    expect(size.cssWidth).toBe(400)
    expect(size.cssHeight).toBe(800)
  })

  it('原始：不传目标尺寸时 CSS 尺寸等于原图像素（1:1）', () => {
    const size = computeImagePageSize(1000, 2000, {}, 1)
    expect(size.cssWidth).toBe(1000)
    expect(size.cssHeight).toBe(2000)
  })

  it('DPR 乘算进物理像素，且像素尺寸至少为 1', () => {
    const size = computeImagePageSize(1000, 2000, { targetWidth: 500 }, 2)
    expect(size.pixelWidth).toBe(1000)
    expect(size.pixelHeight).toBe(2000)

    const tiny = computeImagePageSize(1000, 2000, { targetWidth: 0.001 }, 1)
    expect(tiny.pixelWidth).toBeGreaterThanOrEqual(1)
    expect(tiny.pixelHeight).toBeGreaterThanOrEqual(1)
  })

  it('fitBox（智能分辨 contain）：取较小缩放比，至少一维精确贴边且不裁切', () => {
    // 竖长页 1000×2000 放进 800×600：按高缩放 0.3 → 300×600（高贴边）
    const tall = computeImagePageSize(1000, 2000, { fitBox: { width: 800, height: 600 } }, 1)
    expect(tall.cssHeight).toBeCloseTo(600, 5)
    expect(tall.cssWidth).toBeCloseTo(300, 5)
    // 宽页 500×250 放进 800×600：按宽缩放 1.6 → 800×400（宽贴边）
    const wide = computeImagePageSize(500, 250, { fitBox: { width: 800, height: 600 } }, 1)
    expect(wide.cssWidth).toBeCloseTo(800, 5)
    expect(wide.cssHeight).toBeCloseTo(400, 5)
  })

  it('fitBox 优先于 targetWidth / targetHeight', () => {
    const size = computeImagePageSize(
      1000,
      2000,
      { fitBox: { width: 500, height: 500 }, targetWidth: 9999, targetHeight: 9999 },
      1
    )
    expect(size.cssHeight).toBeCloseTo(500, 5)
    expect(size.cssWidth).toBeCloseTo(250, 5)
  })
})

describe('imagePageUrl', () => {
  it('按格式构造逐页地址（页码 1 基）', () => {
    expect(imagePageUrl('cbz', 7, 3)).toBe('ireader://cbz/7/3')
    expect(imagePageUrl('mobi', 7, 3)).toBe('ireader://mobi/7/3')
  })

  it('图片型 EPUB 的虚拟页走 epubpage 子协议（与原始文件直出的 epub host 区分）', () => {
    expect(imagePageUrl('epub', 12, 34)).toBe('ireader://epubpage/12/34')
    expect(imagePageUrl('dir', 3, 1)).toBe('ireader://dir/3/1')
  })
})
