// 静默目录异步扫描单测：目录/文件识别口径与导入扫描一致，带文件身份与修改时间

import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { scanWatchRoot } from './libraryScan'

const tmpRoots: string[] = []

function makeTmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ireader-watchscan-'))
  tmpRoots.push(dir)
  return dir
}

function touch(filePath: string, content = 'x'): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content)
}

afterEach(() => {
  for (const dir of tmpRoots.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('静默目录扫描', () => {
  it('容器目录下逐本识别：图片文件夹、单文件、混排容器；隐藏目录跳过', async () => {
    const root = makeTmp()
    const comicDir = path.join(root, '系列A', '第一卷')
    touch(path.join(comicDir, '001.jpg'))
    touch(path.join(comicDir, '002.png'))
    touch(path.join(root, '系列A', '单话.cbz'))
    touch(path.join(root, '.hidden', 'should-skip.cbz'))
    touch(path.join(root, '__MACOSX', 'skip.cbz'))
    touch(path.join(root, 'readme.txt'))

    const result = await scanWatchRoot(root, 9)
    expect(result.complete).toBe(true)
    const paths = result.entries.map((e) => [path.relative(root, e.path), e.format, e.rootId])
    expect(paths).toEqual(
      expect.arrayContaining([
        [path.join('系列A', '第一卷'), 'dir', 9],
        [path.join('系列A', '单话.cbz'), 'cbz', 9],
      ])
    )
    expect(result.entries).toHaveLength(2)
    const dirEntry = result.entries.find((e) => e.format === 'dir')!
    expect(dirEntry.isDir).toBe(true)
    expect(dirEntry.mtimeMs).toBeGreaterThan(0)
    const fileEntry = result.entries.find((e) => e.format === 'cbz')!
    expect(fileEntry.isDir).toBe(false)
    expect(fileEntry.size).toBe(1)
  })

  it('画廊 info.json 的 id 带进快照；符号链接不跟随', async () => {
    const root = makeTmp()
    const gallery = path.join(root, '567889_某本漫画')
    touch(path.join(gallery, '0001.jpg'))
    fs.writeFileSync(
      path.join(gallery, 'info.json'),
      JSON.stringify({
        id: '567889',
        num_pages: 1,
        full_title: 'English Title | 中文标题',
        artists: ['Some Artist'],
      }),
      'utf8'
    )
    // 根目录的另一处建符号链接：不能重复扫进来（Windows 无权限时跳过创建）
    try {
      fs.symlinkSync(gallery, path.join(root, 'link-to-gallery'), 'junction')
    } catch {
      // 环境不支持符号链接也不影响主要断言
    }

    const result = await scanWatchRoot(root, 3)
    expect(result.entries).toHaveLength(1)
    expect(result.entries[0].format).toBe('dir')
    expect(result.entries[0].galleryId).toBe('567889')
    expect(result.entries[0].incomplete).toBe(false)
  })

  it('info.json 页数 > 实际图片数：标记 incomplete（下载没下完的半截书）', async () => {
    const root = makeTmp()
    const gallery = path.join(root, '629940_下载中')
    touch(path.join(gallery, '0001.webp'))
    fs.writeFileSync(
      path.join(gallery, 'info.json'),
      JSON.stringify({ id: '629940', num_pages: 156, full_title: '某本漫画' }),
      'utf8'
    )
    const result = await scanWatchRoot(root, 1)
    expect(result.entries).toHaveLength(1)
    expect(result.entries[0].incomplete).toBe(true)

    // 补齐图片后（这里补到 156 张）就不再是半截书
    for (let i = 2; i <= 156; i++) {
      touch(path.join(gallery, `${String(i).padStart(4, '0')}.webp`))
    }
    const again = await scanWatchRoot(root, 1)
    expect(again.entries[0].incomplete).toBe(false)
  })

  it('根目录本身就是图片文件夹时当作一本 dir 书', async () => {
    const root = makeTmp()
    touch(path.join(root, '001.jpg'))
    const result = await scanWatchRoot(root, 1)
    expect(result.entries).toHaveLength(1)
    expect(result.entries[0].format).toBe('dir')
    expect(result.entries[0].path).toBe(fs.realpathSync(root))
  })

  it('目录不存在时抛错（调用方记 last_error 并跳过删除）', async () => {
    await expect(scanWatchRoot(path.join(os.tmpdir(), 'ireader-no-such-dir-xyz'), 1)).rejects.toThrow()
  })
})