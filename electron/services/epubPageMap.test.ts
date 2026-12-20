// epubPageMap 单元测试：图片引用抽取 / 判定规则 / 页表扁平化 / 路径归一 / 按页读图
// 夹具用 zipFixture 手写 STORED zip 字节流，不依赖第三方打包库
// 对应设计文档 specs/20261117-第二批UI与阅读体验优化-架构设计.md §1.4.2 / T02 验收

import { afterAll, describe, expect, it } from 'vitest'
import {
  bodyTextLength,
  clearPageMapCache,
  decidePaged,
  EPUB_PAGED_SAMPLE,
  epubPageMapInfoOf,
  extractImageRefs,
  pageMapOf,
  readMappedPage,
} from './epubPageMap'
import { createFixtureDir, epubSkeleton, type FixtureFile } from './zipFixture'

const fixtures = createFixtureDir('ireader-pagemap-test-')
afterAll(() => {
  clearPageMapCache()
  fixtures.cleanup()
})

/** 一张「JPEG」：只有头两字节 + 序号，用来断言取到的是哪一张 */
function jpegOf(index: number): Buffer {
  return Buffer.from([0xff, 0xd8, index & 0xff, 0x00, 0x10])
}

const pageDoc = (...srcs: string[]): string =>
  `<html><body>${srcs.map((s) => `<div><img src="${s}" alt=""/></div>`).join('')}</body></html>`

// ---------- 纯函数：图片引用抽取 ----------

describe('extractImageRefs', () => {
  it('按文档顺序取全部 img / svg image 引用', () => {
    const html =
      '<div><img src="a.jpg"/></div>' +
      '<svg><image xlink:href="../i/2.jpg"/></svg>' +
      "<div><img alt='x' src='c.png'></div>" +
      '<svg><image href="4.webp"/></svg>'
    expect(extractImageRefs(html)).toEqual(['a.jpg', '../i/2.jpg', 'c.png', '4.webp'])
  })

  it('跳过 data: / 外部协议 / 协议相对地址 / 同文档锚点', () => {
    const html =
      '<img src="data:image/png;base64,AAAA"/>' +
      '<img src="https://example.com/a.jpg"/>' +
      '<img src="//cdn.example.com/b.jpg"/>' +
      '<svg><image href="#frag"/></svg>' +
      '<img src="ok.jpg"/>'
    expect(extractImageRefs(html)).toEqual(['ok.jpg'])
  })

  it('实体转义与单双引号都能解析', () => {
    expect(extractImageRefs('<img src="a&amp;b.jpg"/>')).toEqual(['a&b.jpg'])
  })

  it('无图文档返回空数组', () => {
    expect(extractImageRefs('<html><body><p>只有文字</p></body></html>')).toEqual([])
  })

  it('同篇重复引用同一张图只记一次（MOBI 转出的放大镜副本）', () => {
    const html =
      '<div><img src="../images/00006.jpeg" class="singlepage"/></div>' +
      '<div id="p1"><img src="../images/00006.jpeg" class="target-mag5"/></div>' +
      '<div id="p2"><img src="../images/00007.jpeg" class="target-mag7"/></div>' +
      '<div id="p3"><img src="../images/00006.jpeg" class="target-mag9"/></div>'
    expect(extractImageRefs(html)).toEqual(['../images/00006.jpeg', '../images/00007.jpeg'])
  })
})

describe('bodyTextLength', () => {
  it('丢弃 head / script / style，只数正文', () => {
    const html =
      '<html><head><title>书名</title><style>.a{color:red}</style></head>' +
      '<body><script>var a=1</script><p>只有文字</p></body></html>'
    expect(bodyTextLength(html)).toBe(4)
  })

  it('长正文超过 image-only 阈值（200）', () => {
    expect(bodyTextLength(`<p>${'字'.repeat(260)}</p>`)).toBeGreaterThan(200)
  })
})

// ---------- 纯函数：判定规则 ----------

describe('decidePaged', () => {
  it('抽样常量与文档约定一致', () => {
    expect(EPUB_PAGED_SAMPLE).toBe(8)
  })

  it('image-only 比例 ≥ 0.6 判为图片书', () => {
    expect(
      decidePaged({ docCount: 16, sample: 8, imageOnlyDocs: 7, maxImgsPerDoc: 20, totalImgs: 200 })
    ).toBe(true)
    // 边界：5/8 = 0.625 通过，4/8 = 0.5 不通过
    expect(
      decidePaged({ docCount: 8, sample: 8, imageOnlyDocs: 5, maxImgsPerDoc: 3, totalImgs: 12 })
    ).toBe(true)
    expect(
      decidePaged({ docCount: 8, sample: 8, imageOnlyDocs: 4, maxImgsPerDoc: 3, totalImgs: 10 })
    ).toBe(false)
  })

  it('双图证据：单篇 ≥8 图且全篇 ≥20 图也判为图片书', () => {
    expect(
      decidePaged({ docCount: 2, sample: 2, imageOnlyDocs: 0, maxImgsPerDoc: 12, totalImgs: 20 })
    ).toBe(true)
    // 图不够多则不算
    expect(
      decidePaged({ docCount: 2, sample: 2, imageOnlyDocs: 0, maxImgsPerDoc: 7, totalImgs: 19 })
    ).toBe(false)
  })

  it('30 章纯文字书判为文字型', () => {
    expect(
      decidePaged({ docCount: 30, sample: 8, imageOnlyDocs: 0, maxImgsPerDoc: 0, totalImgs: 0 })
    ).toBe(false)
  })

  it('抽样为 0（空书）不崩，判为文字型', () => {
    expect(
      decidePaged({ docCount: 0, sample: 0, imageOnlyDocs: 0, maxImgsPerDoc: 0, totalImgs: 0 })
    ).toBe(false)
  })
})

// ---------- 端到端：页表扁平化与按页读图 ----------

/** 一文档 23 图 + 一纯文字长文 + 首尾各一张封面图 */
function imageBookFixture(): string {
  const docs = ['Text/cover.xhtml', 'Text/p1.xhtml', 'Text/note.xhtml', 'Text/p2.xhtml']
  const files: FixtureFile[] = epubSkeleton(docs)
  files.push({ name: 'OEBPS/Text/cover.xhtml', text: pageDoc('../Images/001.jpg') })
  files.push({
    name: 'OEBPS/Text/p1.xhtml',
    text: pageDoc(...Array.from({ length: 23 }, (_, i) => `../Images/s${i + 1}.jpg`)),
  })
  files.push({
    name: 'OEBPS/Text/note.xhtml',
    text: `<html><body><p>${'前情提要'.repeat(80)}</p></body></html>`,
  })
  files.push({ name: 'OEBPS/Text/p2.xhtml', text: pageDoc('../Images/999.jpg') })

  files.push({ name: 'OEBPS/Images/001.jpg', data: jpegOf(1) })
  for (let i = 1; i <= 23; i++) {
    files.push({ name: `OEBPS/Images/s${i}.jpg`, data: jpegOf(100 + i) })
  }
  files.push({ name: 'OEBPS/Images/999.jpg', data: jpegOf(9) })
  return fixtures.write(files)
}

describe('pageMapOf（图片型 EPUB）', () => {
  it('判定为 paged，并把一文档 23 图扁平化成 23 页；纯文字文档贡献 0 页', async () => {
    const filePath = imageBookFixture()
    const map = await pageMapOf(filePath)
    expect(map.paged).toBe(true)
    expect(map.docCount).toBe(4)
    // 1（封面）+ 23（p1）+ 0（纯文字）+ 1（p2）= 25
    expect(map.pages).toHaveLength(25)
    // 路径归一：../Images/001.jpg → OEBPS/Images/001.jpg
    expect(map.pages[0]).toEqual({
      docPath: 'OEBPS/Text/cover.xhtml',
      imagePath: 'OEBPS/Images/001.jpg',
    })
    expect(map.pages[1].docPath).toBe('OEBPS/Text/p1.xhtml')
    expect(map.pages[1].imagePath).toBe('OEBPS/Images/s1.jpg')
    expect(map.pages[23].imagePath).toBe('OEBPS/Images/s23.jpg')
    // 纯文字文档不占页：第 25 页直接是 p2 的图
    expect(map.pages[24]).toEqual({
      docPath: 'OEBPS/Text/p2.xhtml',
      imagePath: 'OEBPS/Images/999.jpg',
    })
  })

  it('epubPageMapInfoOf 返回 paged / pageCount / docCount', async () => {
    const filePath = imageBookFixture()
    await expect(epubPageMapInfoOf(filePath)).resolves.toEqual({
      paged: true,
      pageCount: 25,
      docCount: 4,
    })
  })

  it('readMappedPage 取到对应图片；越界与非整数返回 null', async () => {
    const filePath = imageBookFixture()
    const map = await pageMapOf(filePath)
    const first = await readMappedPage(filePath, map, 1)
    expect(first?.contentType).toBe('image/jpeg')
    expect(first?.data.equals(jpegOf(1))).toBe(true)

    // 第 5 页 = p1 的第 4 张图
    const fifth = await readMappedPage(filePath, map, 5)
    expect(fifth?.data.equals(jpegOf(104))).toBe(true)

    const last = await readMappedPage(filePath, map, 25)
    expect(last?.data.equals(jpegOf(9))).toBe(true)

    expect(await readMappedPage(filePath, map, 0)).toBeNull()
    expect(await readMappedPage(filePath, map, 26)).toBeNull()
    expect(await readMappedPage(filePath, map, 1.5)).toBeNull()
  })

  it('页表缓存命中：同文件二次调用返回同一份结果', async () => {
    const filePath = imageBookFixture()
    const a = await pageMapOf(filePath)
    const b = await pageMapOf(filePath)
    expect(b).toBe(a)
  })
})

describe('pageMapOf（文字型 EPUB）', () => {
  function textBookFixture(): string {
    const docs = Array.from({ length: 30 }, (_, i) => `Text/ch${i + 1}.xhtml`)
    const files: FixtureFile[] = epubSkeleton(docs)
    for (const doc of docs) {
      files.push({
        name: `OEBPS/${doc}`,
        text: `<html><body><h1>第 ${doc} 章</h1><p>${'正文内容'.repeat(60)}</p></body></html>`,
      })
    }
    return fixtures.write(files)
  }

  it('30 章纯文字书判为 paged=false，页表为空', async () => {
    const filePath = textBookFixture()
    const map = await pageMapOf(filePath)
    expect(map.paged).toBe(false)
    expect(map.docCount).toBe(30)
    expect(map.pages).toEqual([])
    await expect(epubPageMapInfoOf(filePath)).resolves.toEqual({
      paged: false,
      pageCount: 0,
      docCount: 30,
    })
  })

  it('读不出结构（缺 container.xml）时安全退化为非 paged', async () => {
    const broken = fixtures.write([{ name: 'mimetype', text: 'application/epub+zip' }])
    const map = await pageMapOf(broken)
    expect(map.paged).toBe(false)
    expect(map.pages).toEqual([])
  })

  it('书文件不存在时返回空页表而不是抛错', async () => {
    const missing = fixtures.write([{ name: 'mimetype', text: 'application/epub+zip' }])
    // 删掉文件后 stat 失败：走 ENOENT 兜底分支
    const fs = await import('node:fs')
    fs.rmSync(missing)
    const map = await pageMapOf(missing)
    expect(map.paged).toBe(false)
    expect(map.pages).toEqual([])
  })
})
