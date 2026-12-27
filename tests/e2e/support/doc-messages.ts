// 文字文档编辑器弹出的消息（sonner 的提示；specs/doc-editor/guards.spec.ts 与 tables.spec.ts）：从某一刻起记下每条弹出的消息的文字，
// 按先后。守卫取消命令时各说明一次，用例按条数与文字核对“说了、只说一次”
import type { Page } from '@playwright/test'
import { expect } from './fixtures.ts'
import { TOAST } from './shortcut-sweep.ts'

declare global {
  interface Window {
    /** 开始记录之后弹出的消息的文字，按先后（recordDocMessages） */
    __docMessages?: string[]
  }
}

/** 从现在起记下每条弹出的消息：sonner 每弹出一条，页面里加进一个元素（同一条不会再加一次） */
export async function recordDocMessages(page: Page): Promise<void> {
  await page.evaluate((selector) => {
    const log: string[] = []
    window.__docMessages = log
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof Element))
            continue
          for (const toast of node.matches(selector) ? [node] : node.querySelectorAll(selector))
            log.push((toast.textContent ?? '').trim())
        }
      }
    }).observe(document.body, { childList: true, subtree: true })
  }, TOAST)
}

/** 开始记录之后弹出的消息 */
export async function docMessages(page: Page): Promise<string[]> {
  return page.evaluate(() => [...window.__docMessages ?? []])
}

/**
 * 等弹出的消息都消失（SDK 定的 3 秒），之后再点功能区的页签。两行的消息、三条叠着的消息正好盖住页签的中心：消息还在滑下来时点过去，
 * 鼠标先停在页签上、消息再滑到它下面，而鼠标停在消息上时 sonner 不让它消失，页签就一直点不到。调用之前鼠标要在别处
 */
export async function messagesGone(page: Page): Promise<void> {
  await expect(page.locator(TOAST), '弹出的消息都消失').toHaveCount(0, { timeout: 15_000 })
}
