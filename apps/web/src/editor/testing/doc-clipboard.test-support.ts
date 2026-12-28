// 文字文档真实的剪贴板服务（M6-P4 S6 spec §9）：docs-ui 1.0.1 没有导出这个类，界面插件又在 jsdom 里起不来，所以从插件登记的依赖里取出来。
// 粘贴的先后（自己先读一遍 HTML 里的 data: 图片、换一种方式时先撤销再重新粘贴、写不成就重做）都是 SDK 真的那一套，写进文档的命令也是；
// 只有系统剪贴板是替身
import type { Dependency, Univer } from '@univerjs/core'
import type { DocPastePayload } from '../internal-api/common-ui.ts'
import { ICommandService } from '@univerjs/core'
import { DocHtmlExportService, IDocClipboardService, InnerPasteCommand, UniverDocsUIPlugin } from '@univerjs/docs-ui'
import { IClipboardInterfaceService } from '@univerjs/ui'
import { injectorOf } from '../internal-api/common.ts'

/** SDK 复制时写进剪贴板的完整片段 */
export function docFragment(doc: object): string {
  return JSON.stringify({ version: 1, kind: 'univer-doc-fragment', doc })
}

/** 编码之后放在 HTML 注释里的那一份：有它，SDK 就不看 HTML 本身 */
export function docFragmentComment(doc: object): string {
  return `<!--univer-doc-fragment:${btoa(docFragment(doc))}-->`
}

/** docs-ui 的界面插件登记的依赖里认得的那一项 */
function docsUIDependency(known: (token: unknown) => boolean): Dependency {
  const registered: Dependency[] = []
  const { _initDependencies: register } = UniverDocsUIPlugin.prototype as unknown as { readonly _initDependencies: (this: object, injector: object) => void }
  register.call({ _config: {} }, { add: (dependency: Dependency) => void registered.push(dependency) })
  const found = registered.find(([token]) => known(token))
  if (found === undefined)
    throw new Error('docs-ui 的插件没有登记这一项')
  return found
}

export interface DocClipboard {
  readonly service: IDocClipboardService
  /** 从粘贴的入口粘贴 */
  readonly paste: (payload: Partial<DocPastePayload>) => Promise<boolean>
}

/** 给一份打开的文档（doc-layout.test-support.ts 的 openLaidOutDoc）装上；system 是系统剪贴板的替身，不给时当作浏览器没有这个接口 */
export function openDocClipboard(univer: Univer, system: object = { supportClipboard: false }): DocClipboard {
  const injector = injectorOf(univer)
  injector.add([IClipboardInterfaceService, { useValue: system as never }])
  injector.add([DocHtmlExportService])
  injector.add(docsUIDependency(token => (token as { readonly name?: string }).name === 'DocMenuStyleService'))
  injector.add(docsUIDependency(token => token === IDocClipboardService))
  injector.get(ICommandService).registerCommand(InnerPasteCommand)
  const service = injector.get(IDocClipboardService)
  return { service, paste: async payload => service.legacyPaste({ files: [], ...payload }) }
}
