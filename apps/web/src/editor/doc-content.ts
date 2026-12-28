// 内容进到文字文档的几条路（M6-P4）：粘贴、超链接、插入图片、带着文件的粘贴与拖放。各自的规则在 doc-links/、doc-images/、doc-paste/，
// 这里只管装哪些、按什么先后、互相怎么接：
// - 都在创建文档之后装：要接管的命令、菜单与剪贴板服务由 SDK 的插件在那时登记；
// - 链接、图片的插件没有注册时不接管（registered）：命令不在，接管会抛错、文档打不开。由打开自检报出，页面以只读打开并说明（A17）；
//   插件在、命令却不在（SDK 升级改了名）仍然抛错；
// - 阅读时只接管链接的点击与复制出去的内容，并拦下拖进来的文件：不拦的话浏览器会打开它、离开这个页面；
// - SDK 的界面渲染完成时才登记自己的菜单、订阅图片的通知，要排在它后面的留到 rendered 再装（M6-P6）。
// 怎么读这份文档、怎么放光标、怎么说明由 doc-editor.ts 交来
import type { ProfileResourceName } from '@nerve-office/contracts'
import type { ITextStyle, Univer } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'
import type { DocImagesOptions } from './doc-images/image-policy.ts'
import type { DocLinksOptions } from './doc-links/link-policy.ts'
import type { EditorAccess } from './editor-access.ts'
import type { DOC_PROFILE_ID } from './profile/doc-profile.ts'
import { createCleanupStack } from './cleanup-stack.ts'
import { installDocImages } from './doc-images/image-policy.ts'
import { watchDocImageTransfer } from './doc-images/image-transfer.ts'
import { installDocLinks } from './doc-links/link-policy.ts'
import { installDocPaste } from './doc-paste/paste-policy.ts'
import { hideDeadDocMenuItems, keepDocImageCrops, plainDocPasteNext } from './internal-api/common-ui.ts'
import { DOC_READ_ONLY_MESSAGE, DOC_UNSUPPORTED_MESSAGE } from './profile/doc-locale.ts'

export interface DocContentOptions extends DocImagesOptions {
  readonly access: EditorAccess
  /** 这项资源所属的插件注册了没有（打开自检核对的同一份 hook 名） */
  readonly registered: (resource: ProfileResourceName<typeof DOC_PROFILE_ID>) => boolean
  /** 现在的正文；编辑器正在销毁时为 undefined */
  readonly body: DocLinksOptions['body']
  /** 在这个位置键入的文字的样式 */
  readonly typingStyle: (offset: number) => ITextStyle
  readonly notify: (message: string) => void
}

export interface DocContent {
  /** 渲染完成之后调用一次 */
  readonly rendered: () => void
  /** 开始切换编辑模式时收尾：还开着的裁剪框写进文档，还没做完的插入取消、已经插进去的保留 */
  readonly settle: () => void
  readonly dispose: () => void
}

/** 装上：创建文档之后调用。交回的 dispose 先取消还没做完的 */
export function installDocContent(univer: Univer, univerAPI: FUniver, options: DocContentOptions): DocContent {
  const { unitId, access, container, origin, registered, body, typingStyle, notify } = options
  const cleanup = createCleanupStack()
  if (registered('DOC_HYPER_LINK_PLUGIN'))
    cleanup.defer(installDocLinks(univer, univerAPI, { unitId, access, body, typingStyle }))
  const images = access === 'edit' && registered('DOC_DRAWING_PLUGIN') ? installDocImages(univer, univerAPI, options) : undefined
  if (images !== undefined)
    cleanup.defer(images.dispose)
  cleanup.defer(installDocPaste(univer, univerAPI, { unitId, access, origin, body, images, notify }))
  cleanup.defer(watchDocImageTransfer({
    unitId,
    container,
    paste: images === undefined ? undefined : files => images.insertFiles('paste', files),
    plainText: () => plainDocPasteNext(univer),
    drop: (files, point) => {
      if (images === undefined)
        notify(access === 'read' ? DOC_READ_ONLY_MESSAGE : DOC_UNSUPPORTED_MESSAGE)
      else
        images.insertFiles('insert', files, point)
    },
  }))
  return {
    rendered: () => {
      // 裁剪过的图片（UR-083）：画布上的裁剪范围照数据放回去；阅读时重新排版也会走到
      const crops = keepDocImageCrops(univer, unitId)
      cleanup.defer(() => crops.dispose())
      if (access === 'edit')
        hideDeadDocMenuItems(univer)
    },
    settle: () => images?.settle(),
    dispose: cleanup.run,
  }
}
