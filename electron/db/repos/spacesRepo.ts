// 自定义空间的数据访问：只负责行级 CRUD，名称/归属校验在 spaceService
import type { Space } from '../../../shared/types'
import { getDatabase } from '../database'

const columns = 'id, title, created_at AS createdAt'

export const spacesRepo = {
  find(id: number): Space | undefined {
    return getDatabase()
      .prepare(`SELECT ${columns} FROM spaces WHERE id = ?`)
      .get(id) as Space | undefined
  },

  list(): Space[] {
    return getDatabase()
      .prepare(`SELECT ${columns} FROM spaces ORDER BY created_at, id`)
      .all() as Space[]
  },

  create(title: string, now: number): Space {
    const row = getDatabase()
      .prepare('INSERT INTO spaces (title, created_at) VALUES (?, ?)')
      .run(title, now)
    return { id: Number(row.lastInsertRowid), title, createdAt: now }
  },

  rename(id: number, title: string): Space | undefined {
    getDatabase().prepare('UPDATE spaces SET title = ? WHERE id = ?').run(title, id)
    return this.find(id)
  },

  remove(id: number): boolean {
    // 外键 ON DELETE SET NULL 统一清空合集 / 文件的归属，不删书也不动合集成员关系
    return getDatabase().prepare('DELETE FROM spaces WHERE id = ?').run(id).changes > 0
  },
}
