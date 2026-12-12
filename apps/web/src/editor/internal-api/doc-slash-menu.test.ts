// SDK 自己的 `/` 菜单发出的打开请求（doc-slash-menu.ts，M6-P3 S10）：文字文档的 E2E 探针按它数 SDK 要开几次菜单
import { Univer } from '@univerjs/core'
import { DocParagraphMenuService } from '@univerjs/docs-ui'
import { IRenderManagerService } from '@univerjs/engine-render'
import { BehaviorSubject } from 'rxjs'
import { describe, expect, it } from 'vitest'
import { watchDocSlashMenuRequests } from './doc-slash-menu.ts'

const UNIT = 'doc-1'

interface Request {
  readonly nonce: number
}

/**
 * 假的 Univer：渲染服务里只有 UNIT 这份文档的渲染单元，单元里的段落菜单服务交出 requests
 * （同 SDK：BehaviorSubject 的 asObservable，订阅时先交出当前的值）
 */
function univerWithMenu(requests: BehaviorSubject<Request | null>): Univer {
  const service = { slashMenuRequest$: requests.asObservable() }
  const unit = {
    with: (token: unknown) => {
      if (token !== DocParagraphMenuService)
        throw new Error('渲染单元里没有这个依赖')
      return service
    },
  }
  const render = { getRenderUnitById: (unitId: string) => unitId === UNIT ? unit : undefined }
  const injector = {
    has: (token: unknown) => token === IRenderManagerService,
    get: (token: unknown) => {
      if (token !== IRenderManagerService)
        throw new Error('注入器里没有这个依赖')
      return render
    },
  }
  return { __getInjector: () => injector } as unknown as Univer
}

describe('SDK 的 `/` 菜单请求（M6-P3 S10）', () => {
  it('数开始之后发出的每一次请求：订阅时交出的当前值不算，关上菜单时的 null 也不算', () => {
    const requests = new BehaviorSubject<Request | null>({ nonce: 1 })
    const watch = watchDocSlashMenuRequests(univerWithMenu(requests), UNIT)
    expect(watch.count()).toBe(0)
    requests.next({ nonce: 2 })
    requests.next(null)
    requests.next({ nonce: 3 })
    expect(watch.count()).toBe(2)
  })

  it('不再数之后（退订），再发出的不算', () => {
    const requests = new BehaviorSubject<Request | null>(null)
    const watch = watchDocSlashMenuRequests(univerWithMenu(requests), UNIT)
    requests.next({ nonce: 1 })
    watch.dispose()
    requests.next({ nonce: 2 })
    expect(watch.count()).toBe(1)
    expect(requests.observed).toBe(false)
  })

  it('取的是这份文档的渲染单元里的段落菜单服务：没有这份文档的渲染单元、没有渲染服务时抛错，不当作没有请求', () => {
    expect(() => watchDocSlashMenuRequests(univerWithMenu(new BehaviorSubject<Request | null>(null)), 'other')).toThrow('没有这份文档的渲染单元')
    const bare = new Univer()
    try {
      expect(() => watchDocSlashMenuRequests(bare, UNIT)).toThrow('没有渲染服务')
    }
    finally {
      bare.dispose()
    }
  })
})
