// 正在显示的图片还能不能读（M6-P5，DEF-088；ADR-023 的 M6-P5 补充）。
// 图片的读权按文档求并集：一张图片可能只因为另一份文档才读得到。那份文档撤权之后，服务端拒绝新的读取，已经解码的像素却会一直显示到下一次
// 重读或重新打开。这里定期向服务端核对正在显示的图片，不下载字节；读不到了的当即清掉像素、换成占位。
// - 每 30 秒一次；页面隐藏、断网、没有许可（会话还没确认、已暂停）或者没有图片时不问；回到前台、恢复联网时立即问一次；
// - 同一时刻至多一次在途；许可变了（暂停、重新确认、换人），在途的那一次作废——恢复时本来就会重读；
// - 没有答复（断网、服务端忙、登录失效）不算读不到：不清像素，下一次再问。登录失效由会话的统一处理接手。
// 表格与文字文档的编辑器、历史预览的图片都由 platform-image-io.ts 读取，核对放在那里，三处一并覆盖，不必各接一遍

/** 同阅读时的检查（document-editor/reading-checks.ts） */
export const IMAGE_PERMISSION_CHECK_MS = 30_000

/** 页面的可见性、联网与计时；测试换成假的 */
export interface ImageCheckPage {
  readonly hidden: () => boolean
  readonly online: () => boolean
  /** 回到前台、恢复联网；返回退订的函数 */
  readonly onReturn: (listener: () => void) => () => void
  /** 过 delayMs 之后调用一次；返回取消的函数 */
  readonly schedule: (callback: () => void, delayMs: number) => () => void
}

const browserPage: ImageCheckPage = {
  hidden: () => document.visibilityState === 'hidden',
  online: () => navigator.onLine,
  onReturn: (listener) => {
    document.addEventListener('visibilitychange', listener)
    window.addEventListener('online', listener)
    return () => {
      document.removeEventListener('visibilitychange', listener)
      window.removeEventListener('online', listener)
    }
  },
  schedule: (callback, delayMs) => {
    const timer = window.setTimeout(callback, delayMs)
    return () => window.clearTimeout(timer)
  },
}

/** 正在显示的图片：规范相对地址 → 这一次解码的凭据（同一地址重读之后就不是它了） */
export type DisplayedImages = ReadonlyMap<string, object>

export interface ImagePermissionCheckOptions {
  /** 现在有许可：会话确认过、没有暂停 */
  readonly allowed: () => boolean
  readonly displayed: () => DisplayedImages
  /** 这些地址里现在还能读的 */
  readonly readable: (sources: readonly string[], signal: AbortSignal) => Promise<ReadonlySet<string>>
  /** 这些读不到了 */
  readonly revoke: (lost: DisplayedImages) => void
  readonly page?: ImageCheckPage
}

export interface ImagePermissionChecks {
  /** 许可变了：在途的那一次作废，重新开始计时 */
  readonly restart: () => void
  readonly dispose: () => void
}

export function createImagePermissionChecks({ allowed, displayed, readable, revoke, page = browserPage }: ImagePermissionCheckOptions): ImagePermissionChecks {
  let pending: AbortController | undefined
  let cancelTimer = (): void => {}
  let disposed = false

  function later(): void {
    cancelTimer()
    cancelTimer = page.schedule(check, IMAGE_PERMISSION_CHECK_MS)
  }

  function check(): void {
    if (disposed)
      return
    later()
    if (pending !== undefined || page.hidden() || !page.online() || !allowed())
      return
    const asked = displayed()
    if (asked.size === 0)
      return
    const current = new AbortController()
    pending = current
    const settle = (answer?: ReadonlySet<string>): void => {
      if (pending !== current)
        return
      pending = undefined
      if (answer === undefined)
        return
      const lost = new Map([...asked].filter(([source]) => !answer.has(source)))
      if (lost.size > 0)
        revoke(lost)
    }
    readable([...asked.keys()], current.signal).then(settle, () => settle())
  }

  function abandon(): void {
    const current = pending
    pending = undefined
    current?.abort(new DOMException('图片许可已更新', 'AbortError'))
  }

  const stopWatching = page.onReturn(check)
  later()
  return {
    restart: () => {
      if (disposed)
        return
      abandon()
      later()
    },
    dispose: () => {
      if (disposed)
        return
      disposed = true
      abandon()
      cancelTimer()
      stopWatching()
    },
  }
}
