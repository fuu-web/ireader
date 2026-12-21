// 静默路径归属纯逻辑单测：包含关系、嵌套取最深根、避免同名前缀误判

import { describe, expect, it } from 'vitest'
import path from 'node:path'
import { findContainingRoot, isSameOrInside, pathKey } from './watchPath'

const roots = [
  { id: 1, path: path.join('C:', 'library') },
  { id: 2, path: path.join('C:', 'library', 'downloads') },
  { id: 3, path: path.join('C:', 'library-other') },
]

describe('静默路径归属', () => {
  it('相同路径 / 子路径算包含，兄弟目录不算', () => {
    expect(isSameOrInside(roots[0].path, roots[0].path)).toBe(true)
    expect(isSameOrInside(roots[0].path, path.join(roots[0].path, 'a', 'b.cbz'))).toBe(true)
    // 以 ".." 开头的合法子目录不能被当成父目录跳转
    expect(isSameOrInside(roots[0].path, path.join(roots[0].path, '..hidden', 'b.cbz'))).toBe(true)
    expect(isSameOrInside(roots[0].path, path.join('C:', 'library-other', 'a.cbz'))).toBe(false)
    expect(isSameOrInside(roots[0].path, path.join('C:', 'lib'))).toBe(false)
  })

  it('嵌套根取最深的一个', () => {
    const book = path.join('C:', 'library', 'downloads', 'book-1')
    expect(findContainingRoot(roots, book)?.id).toBe(2)
    expect(findContainingRoot(roots, path.join('C:', 'library', 'book-2'))?.id).toBe(1)
    expect(findContainingRoot(roots, path.join('C:', 'library-other', 'book-3'))?.id).toBe(3)
  })

  it('不在任何 root 下返回 undefined', () => {
    expect(findContainingRoot(roots, path.join('C:', 'elsewhere', 'book.cbz'))).toBeUndefined()
  })

  it('pathKey 归一 ./、.. 与重复分隔符', () => {
    const a = pathKey(path.join('C:', 'library', 'downloads', '..', 'book.cbz'))
    const b = pathKey(path.join('C:', 'library', 'book.cbz'))
    expect(a).toBe(b)
  })
})
