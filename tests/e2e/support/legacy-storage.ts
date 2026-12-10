import type { Page } from '@playwright/test'

export const LEGACY_SDK_DB = 'UniverLocalStorage'
export const UNRELATED_DB = 'nerve-e2e-unrelated'

/** 旧版本真实数据库；种一项非文档偏好并关闭连接，不伪造删除结果。 */
export async function seedLegacyDatabase(page: Page, name = LEGACY_SDK_DB): Promise<void> {
  await page.evaluate(async (name) => {
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open(name)
      open.onupgradeneeded = () => open.result.createObjectStore('kv')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        const tx = db.transaction('kv', 'readwrite')
        tx.objectStore('kv').put('unchanged', 'legacy-before')
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
        tx.onabort = () => {
          db.close()
          reject(tx.error)
        }
      }
    })
  }, name)
}

/** 不存在时取消创建，观察不会留下新库。 */
export async function legacyDatabaseKeys(page: Page, name = LEGACY_SDK_DB): Promise<readonly string[] | null> {
  return page.evaluate(async (name) => {
    return new Promise<string[] | null>((resolve, reject) => {
      const open = indexedDB.open(name)
      let absent = false
      open.onupgradeneeded = () => {
        absent = true
        open.transaction?.abort()
      }
      open.onerror = () => absent ? resolve(null) : reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        const tx = db.transaction('kv', 'readonly')
        const keys = tx.objectStore('kv').getAllKeys()
        tx.oncomplete = () => {
          db.close()
          resolve(keys.result.map(String))
        }
        tx.onabort = () => {
          db.close()
          reject(tx.error)
        }
      }
    })
  }, name)
}

export async function seedLegacyKeys(page: Page, userId: string): Promise<void> {
  await page.evaluate((userId) => {
    const keys = [
      `nerve-office:pending-save:${userId}:original`,
      'nerve-office:pending-save:other-user:original',
      'nerve-office:pending-save:old-document',
      'nerve-office:reload:old',
      'nerve-office:edit-request:old',
      'UniverLocalStorage/legacy',
      'univer-mobile-recent-formula-functions',
      'unrelated-key',
    ]
    for (const key of keys) {
      localStorage.setItem(key, 'unchanged')
      // SDK 偏好从不在 sessionStorage；只种实际历史记号。
      if (key.startsWith('nerve-office:'))
        sessionStorage.setItem(key, 'unchanged')
    }
  }, userId)
}

export async function remainingLegacyKeys(page: Page) {
  return page.evaluate(() => {
    const relevant = (key: string) => key.startsWith('nerve-office:pending-save:') || key.startsWith('nerve-office:reload:')
      || key.startsWith('nerve-office:edit-request:') || key.startsWith('UniverLocalStorage/') || key === 'univer-mobile-recent-formula-functions' || key === 'unrelated-key'
    return { local: Object.keys(localStorage).filter(relevant).sort(), session: Object.keys(sessionStorage).filter(relevant).sort() }
  })
}

/**
 * 在当前页面照 SDK 的写法占住旧库：ui 包的本机存储驱动在模块求值时就用 v1 打开它、升级时建 `kv`，从不关闭，也不处理 versionchange（ADR-010）。
 * 这里同样一直开着、收到 versionchange 不关，只记下收到过（sawLegacyDeletion）；页面导航离开或关闭时才释放。
 * 真实的编辑器页引入了 SDK，就这样一直占着它，退出时删库被挡住、如实交回 pending（ADR-020）。M6-P2 S4 起编辑器页的入口不再静态引入 SDK
 * （选中类型之后才引入那一类的编辑器），不带文档身份的探针页（`/editor.html?outboxProbe`）因此不再“顺带”占着它，
 * 用例要模拟冻结的编辑器页时在那一页上调用（分支 CI #115，需求方 2026-12-03 决定）
 */
export async function holdLegacyDatabaseOnCurrentPage(page: Page): Promise<void> {
  await page.evaluate(async (name) => {
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open(name, 1)
      open.onupgradeneeded = () => open.result.createObjectStore('kv')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const observation = { db: open.result, versionchange: false }
        Object.assign(window, { __legacyStorageHeld: observation })
        open.result.onversionchange = () => {
          observation.versionchange = true
        }
        resolve()
      }
    })
  }, LEGACY_SDK_DB)
}

/** 模拟仍开着的旧版页面：在不引入 SDK 的同源页面上占住旧库（holdLegacyDatabaseOnCurrentPage）。关闭页面即释放。 */
export async function holdLegacyDatabase(page: Page): Promise<void> {
  await page.goto('/api/health/ready')
  await holdLegacyDatabaseOnCurrentPage(page)
}

export async function sawLegacyDeletion(page: Page): Promise<boolean> {
  return page.evaluate(() => (window as unknown as { readonly __legacyStorageHeld: { readonly versionchange: boolean } }).__legacyStorageHeld.versionchange)
}
