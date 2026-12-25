// 文字文档的超链接（M6-P4 S3 spec §2、§3）：接管 SDK 的五条命令，所有入口（功能区、浮动工具栏、右键、Ctrl/Cmd+K、悬停弹窗里的编辑与
// 取消链接、Ctrl/Cmd+单击）都按命令的 id 执行，换掉处理函数就都走这里：
// - 打开表单：平台自己的对话框（link-dialog.tsx）；选中文字、光标、已有的链接三种情形由 link-model.ts 判断；
// - 添加、修改、取消：地址先判一次，写进文档的一律是规范写法；变更由平台自己拼（internal-api/doc-link-edit.ts），一次变更、一步撤销；
// - 点击：再判一次地址，新标签页打开，不带 opener 与来路。
// 前四条只在编辑时接管：阅读时“打开表单”由入口守卫取消并说明（profile/doc-entry-guards.ts），另外三条由 SDK 的文档权限与只读防火墙拦下。
// 文字文档只有正文（没有页眉页脚），命令参数里的 segmentId 不看
import type { ITextStyle, Univer } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'
import type { EditorAccess } from '../editor-access.ts'
import type { DocLinkValues } from './link-dialog.tsx'
import type { DocLink, DocLinkTarget, LinkBody } from './link-model.ts'
import { createCleanupStack } from '../cleanup-stack.ts'
import { docTextSelections, focusDoc, replaceDocMenuButton } from '../internal-api/common-ui.ts'
import { linkDocText, replaceCommand, replaceWithDocLink } from '../internal-api/common.ts'
import { normalizeLinkInput, openLinkAddress } from '../link-address.ts'
import { DOC_LINK_TEXTS } from '../profile/doc-locale.ts'
import { DocLinkDialog } from './link-dialog.tsx'
import { docLinkTarget, editTarget, findDocLink, linkText } from './link-model.ts'

/** 接管的命令（docs-hyper-link-ui 1.0.1 的 lib/es/index.js 里的 id） */
export const DOC_LINK_COMMANDS = {
  open: 'doc.operation.show-hyper-link-edit-popup',
  add: 'docs.command.add-hyper-link',
  update: 'docs.command.update-hyper-link',
  remove: 'docs.command.delete-hyper-link',
  follow: 'doc.operation.click-hyper-link',
} as const

const MUTATION = 'doc.mutation.rich-text-editing'
/** 对话框的 id，也是登记组件的名字 */
export const DOC_LINK_DIALOG = 'nerve-doc-link'

/** 用到的正文：链接之外还有文字的样式 */
export interface DocLinksBody extends LinkBody {
  readonly textRuns?: readonly { readonly st: number, readonly ed: number, readonly ts?: ITextStyle }[]
}

export interface DocLinksOptions {
  readonly unitId: string
  readonly access: EditorAccess
  /** 现在的正文；编辑器正在销毁时为 undefined */
  readonly body: () => DocLinksBody | undefined
  /** 在这个位置键入的文字的样式 */
  readonly typingStyle: (offset: number) => ITextStyle
}

function record(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null ? value as Readonly<Record<string, unknown>> : {}
}

/** 文字文档收的地址：规范写法；不合法的与文内锚点（#…，点了无处可去）为 null */
export function docLinkAddress(value: unknown): string | null {
  const href = normalizeLinkInput(value)
  return href === null || href.startsWith('#') ? null : href
}

/** 装上：插件启动之后（创建文档之后）调用；交回的函数撤掉 */
export function installDocLinks(univer: Univer, univerAPI: FUniver, options: DocLinksOptions): () => void {
  const { unitId, access, body, typingStyle } = options
  const cleanup = createCleanupStack()
  const notify = (message: string): void => {
    univerAPI.showMessage({ content: message })
  }
  /** 判过的地址；不能用时说明 */
  const address = (value: unknown): string | null => {
    const href = docLinkAddress(value)
    if (href === null)
      notify(DOC_LINK_TEXTS.addressInvalid)
    return href
  }

  const follow = (params: unknown): boolean => {
    const current = body()
    const link = current === undefined ? undefined : findDocLink(current, record(params).linkId)
    if (link === undefined)
      return false
    const opened = openLinkAddress(link.url)
    if (!opened)
      notify(DOC_LINK_TEXTS.addressInvalid)
    return opened
  }
  const registration = replaceCommand(univer, { id: DOC_LINK_COMMANDS.follow, type: 'operation', handler: follow })
  cleanup.defer(() => registration.dispose())
  if (access === 'read')
    return cleanup.run

  const write = (actions: ReturnType<typeof linkDocText>, caret: number): boolean => Boolean(univerAPI.syncExecuteCommand(MUTATION, {
    unitId,
    segmentId: '',
    actions,
    textRanges: [{ startOffset: caret, endOffset: caret, collapsed: true }],
  }))
  /** 填的文字；空着时用填的地址（照用户写的，不是规范写法） */
  const shownText = (label: unknown, payload: unknown): string => {
    const text = typeof label === 'string' ? linkText(label) : ''
    return text.trim() === '' ? linkText(String(payload)).trim() : text
  }

  const add = (params: unknown): boolean => {
    const { payload, label } = record(params)
    const url = address(payload)
    const current = body()
    if (url === null || current === undefined)
      return false
    const target = docLinkTarget(current, docTextSelections(univer, unitId))
    if (target === undefined) {
      notify(DOC_LINK_TEXTS.nothingSelected)
      return false
    }
    if (target.kind === 'cover')
      return write(linkDocText(target.spans, url), target.caret)
    if (target.kind === 'edit')
      return write(linkDocText([target.link], url), target.link.end)
    const text = shownText(label, payload)
    return write(replaceWithDocLink({ start: target.at, end: target.at }, { text, url, style: typingStyle(target.at) }), target.at + text.length)
  }

  const update = (params: unknown): boolean => {
    const { linkId, startIndex, payload, label } = record(params)
    const url = address(payload)
    const current = body()
    const link = current === undefined ? undefined : findDocLink(current, linkId, startIndex)
    if (url === null || current === undefined || link === undefined)
      return false
    const target = editTarget(current, link)
    const text = shownText(label, payload)
    // 没给文字、文字没有改过、或者链接里有图片与换段：只改地址，文字与样式不动
    if (label === undefined || target.text === undefined || label === target.text)
      return link.url === url || write(linkDocText([link], url), link.end)
    const style = current.textRuns?.find(({ st, ed }) => st <= link.start && link.start < ed)?.ts
    return write(replaceWithDocLink(link, { text, url, style }), link.start + text.length)
  }

  const remove = (params: unknown): boolean => {
    const { linkId, startIndex } = record(params)
    const current = body()
    const link = current === undefined ? undefined : findDocLink(current, linkId, startIndex)
    return link !== undefined && write(linkDocText([link], undefined), link.end)
  }

  const execute = (id: string, params: object): boolean => Boolean(univerAPI.syncExecuteCommand(id, { unitId, ...params }))
  let close = (): void => {}
  cleanup.defer(() => close())
  const show = (target: DocLinkTarget): void => {
    const link: DocLink | undefined = target.kind === 'edit' ? target.link : undefined
    const props = {
      initialText: target.kind === 'insert' ? '' : target.kind === 'edit' ? target.text : undefined,
      initialAddress: target.kind === 'cover' ? target.address : link?.url ?? '',
      submit: ({ text, address: payload }: DocLinkValues): string | undefined => {
        if (payload.trim() === '')
          return DOC_LINK_TEXTS.addressMissing
        if (docLinkAddress(payload) === null)
          return DOC_LINK_TEXTS.addressInvalid
        const done = link === undefined
          ? execute(DOC_LINK_COMMANDS.add, { payload, label: text })
          : execute(DOC_LINK_COMMANDS.update, { linkId: link.id, startIndex: link.start, payload, label: text })
        if (!done)
          return DOC_LINK_TEXTS.failed
        close()
        return undefined
      },
      cancel: () => close(),
      remove: link === undefined
        ? undefined
        : () => {
            execute(DOC_LINK_COMMANDS.remove, { linkId: link.id, startIndex: link.start })
            close()
          },
    }
    // 从悬停弹窗或功能区点过来时焦点可能已经不在正文：先放回去，对话框记下它，关上时才还得回来（同 UR-049）
    focusDoc(univer, unitId)
    const dialog = univerAPI.openDialog({
      id: DOC_LINK_DIALOG,
      title: { title: link === undefined ? DOC_LINK_TEXTS.insertTitle : DOC_LINK_TEXTS.editTitle },
      children: { label: { name: DOC_LINK_DIALOG, props } },
      width: 400,
      // 点到外面不关：填了一半的内容不能就这么没了
      maskClosable: false,
    })
    close = () => dialog.dispose()
  }
  const open = (params: unknown): boolean => {
    const { linkId, startIndex } = record(record(params).link)
    const current = body()
    if (current === undefined)
      return false
    const link = linkId === undefined ? undefined : findDocLink(current, linkId, startIndex)
    const target = link === undefined ? docLinkTarget(current, docTextSelections(univer, unitId)) : editTarget(current, link)
    if (target === undefined) {
      notify(DOC_LINK_TEXTS.nothingSelected)
      return false
    }
    show(target)
    return true
  }

  const component = univerAPI.registerComponent(DOC_LINK_DIALOG, DocLinkDialog)
  cleanup.defer(() => component.dispose())
  for (const [id, type, handler] of [
    [DOC_LINK_COMMANDS.open, 'operation', open],
    [DOC_LINK_COMMANDS.add, 'command', add],
    [DOC_LINK_COMMANDS.update, 'command', update],
    [DOC_LINK_COMMANDS.remove, 'command', remove],
  ] as const) {
    const taken = replaceCommand(univer, { id, type, handler })
    cleanup.defer(() => taken.dispose())
  }
  // SDK 的按钮在没有选中文字时禁用，而且只在选区变化时才算；平台的一直可用，不能做时由上面说明
  replaceDocMenuButton(univer, { id: DOC_LINK_COMMANDS.open, icon: 'LinkIcon', title: 'docs-hyper-link-ui.menu.tooltip', tooltip: 'docs-hyper-link-ui.menu.tooltip' })
  return cleanup.run
}
