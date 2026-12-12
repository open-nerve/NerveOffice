// SDK 自己的 `/` 菜单发出的打开请求（只在测试构建里用：文字文档的 E2E 探针，M6-P3 S10）。
// docs-ui 的段落菜单服务（DocParagraphMenuService，每份文档的渲染单元里一个）判定要开 `/` 菜单时（keydown 的 `/`，或者 input、
// compositionupdate 时输入框里恰为 `/`），在 _openSlashMenu 里同步发出一次请求：slashMenuRequest$ 的非空值，带递增的 nonce；
// 关上菜单时发出 null。段落菜单的组件收到请求之后才渲染菜单、下一帧把焦点移进去。
// 1.0.1 里菜单渲染出来之后可能很快又被关上，也可能没等渲染就已关上：悬停的段落菜单原先在别的段落上时，它的组件卸下时把新开的 `/` 菜单
// 标为不活动，下一次悬停的重算就把菜单换回鼠标所在的段落（P3 实施记录 S10“对照用例”一节）。所以 E2E 判断“SDK 开没开 `/` 菜单”数请求，
// 不看几帧之后菜单还在不在。1.0.1 构建里的行号见 registry.ts 的登记。
// 只数，不交出服务；渲染服务或这份文档的渲染单元不在时抛错，不当作“没有请求”放行
import type { Univer } from '@univerjs/core'
import { DocParagraphMenuService } from '@univerjs/docs-ui'
import { IRenderManagerService } from '@univerjs/engine-render'
import { injectorOf } from './injector.ts'

/** 数这份文档的 SDK 发出的 `/` 菜单请求：从开始数时算起，之前的不算 */
export interface DocSlashMenuRequests {
  /** 开始数之后发出的次数 */
  readonly count: () => number
  /** 不再数（退订） */
  readonly dispose: () => void
}

/** 开始数 unitId 这份文档的 SDK 发出的 `/` 菜单请求 */
export function watchDocSlashMenuRequests(univer: Univer, unitId: string): DocSlashMenuRequests {
  const injector = injectorOf(univer)
  if (!injector.has(IRenderManagerService))
    throw new Error('没有渲染服务：数不了 SDK 的 `/` 菜单请求')
  const render = injector.get(IRenderManagerService).getRenderUnitById(unitId)
  if (render === undefined || render === null)
    throw new Error(`没有这份文档的渲染单元（${unitId}）：数不了 SDK 的 \`/\` 菜单请求`)
  let count = 0
  // 服务的 slashMenuRequest$ 是 BehaviorSubject 的 asObservable：订阅时先同步交出当前的值，那一次不算
  let replayed = false
  const subscription = render.with(DocParagraphMenuService).slashMenuRequest$.subscribe((request) => {
    if (replayed && request !== null)
      count += 1
  })
  replayed = true
  return {
    count: () => count,
    dispose: () => {
      subscription.unsubscribe()
    },
  }
}
