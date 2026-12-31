// 文字文档的粘贴与复制（M6-P4 S6 spec §2）：都接在剪贴板服务上（internal-api/doc-clipboard.ts）。
// - 入口：只有图片文件的交给图片流程；夹带 data: 图片的先逐张上传；其余交给 SDK，做完之后把没能照原样带进来的说清楚；
// - 转换：SDK 把 HTML 转成正文的那一步换成平台的（html-blocks.ts）；内部片段、同页刚复制的内容仍由 SDK 还原；
// - 清洗：写进文档之前都经过 paste-clean.ts。粘贴选项切换方式时 SDK 重新粘贴，同样经过；
// - 什么也不剩时在命令执行前取消：SDK 不看正文是不是空的，会把选中的文字、整行、整张表格删掉；
// - 写到一半出错（SDK 排不出来）时把正文退回粘贴之前：SDK 自己不退，会照常自动保存，这份文档就再也打不开；
// - 说明：粘贴做完时说一次。粘贴选项换一种方式不经过入口，这时才少了的在写进文档之后补说，说过的不再说；
// - 复制：阅读时也能复制，所以两种打开方式都装（copied-cells.ts）。
// 创建文档之后装（剪贴板服务由 docs-ui 在文档插件启动时提供）
import type { IDocumentBody, IDocumentData, Univer } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'
import type { DocImages } from '../doc-images/image-policy.ts'
import type { EditorAccess } from '../editor-access.ts'
import type { PasteReport } from './paste-clean.ts'
import { createCleanupStack } from '../cleanup-stack.ts'
import { docPositionAt } from '../doc-structure.ts'
import { docTextArea, docTextSelections, dropDocFragment, hookDocClipboard, interceptDocPaste, replaceDocHtmlConverter, transformCopiedHtml, undoBrokenDocPaste } from '../internal-api/common-ui.ts'
import { docImageDrawing, docPartialCellsSelected, docSelectionKey, onDocBodyChange, platformImage } from '../internal-api/common.ts'
import { DOC_PASTE_TEXTS } from '../profile/doc-locale.ts'
import { prepareCopiedHtml, shiftCopiedCells } from './copied-cells.ts'
import { buildDocFragment } from './doc-fragment.ts'
import { readPasteHtml } from './html-blocks.ts'
import { inlineImages } from './inline-images.ts'
import { cleanPaste, newPasteReport } from './paste-clean.ts'
import { pasteNotice } from './paste-notice.ts'
import { pasteHtmlWorthReading, pastesOnlyFiles } from './paste-route.ts'

/** SDK 把粘贴的正文写进文档（docs-ui 1.0.1） */
const INNER_PASTE = 'doc.command.inner-paste'
/** 正文的宽与左边的页边距取不到时（还没有排版）用的：平台文字文档新建时的 */
const TEXT_AREA = { width: 660, marginLeft: 66.67 }

export interface DocPasteOptions {
  readonly unitId: string
  readonly access: EditorAccess
  readonly origin: string
  /** 现在的正文；编辑器正在销毁时为 undefined */
  readonly body: () => Pick<IDocumentBody, 'dataStream'> | undefined
  /** 插入图片；阅读时、图片的插件没有注册时没有 */
  readonly images: Pick<DocImages, 'insertFiles' | 'uploadThen'> | undefined
  readonly notify: (message: string) => void
}

/** 装上；交回摘掉 */
export function installDocPaste(univer: Univer, univerAPI: FUniver, options: DocPasteOptions): () => void {
  const { unitId, access, origin, body, images, notify } = options
  const cleanup = createCleanupStack()
  const defer = (installed: { readonly dispose: () => void }): void => cleanup.defer(() => installed.dispose())
  defer(transformCopiedHtml(univer, prepareCopiedHtml))
  if (access === 'read') {
    defer(hookDocClipboard(univer, { copied: shiftCopiedCells }))
    return cleanup.run
  }

  /** 正在写进文档的这一份里没能带进来的 */
  let report: PasteReport = newPasteReport()
  /** 这一次粘贴正在经过入口：做完之后由入口说明 */
  let entering = false
  /** 这一次粘贴已经说过的 */
  let said: string | undefined
  const say = (done: boolean): void => {
    const message = pasteNotice(report, done)
    report = newPasteReport()
    if (message === undefined || message === said)
      return
    said = message
    notify(message)
  }
  const dataStream = (): string => body()?.dataStream ?? ''
  const reading = {
    get contentWidth() {
      return (docTextArea(univer, unitId) ?? TEXT_AREA).width
    },
    get marginLeft() {
      return (docTextArea(univer, unitId) ?? TEXT_AREA).marginLeft
    },
    image: (source: unknown, { width, height }: { readonly width: number, readonly height: number }): object | undefined => {
      const image = typeof source === 'string' ? platformImage({ source, width: Math.round(width), height: Math.round(height) }, origin) : undefined
      if (image === undefined)
        return undefined
      const scale = Math.min(1, reading.contentWidth / width)
      return docImageDrawing({ unitId, source: image.source, width: width * scale, height: height * scale })
    },
    intoCell: (): boolean => docPartialCellsSelected(univer, unitId)
      || docTextSelections(univer, unitId).some(({ start, end }) => [start, end].some(offset => docPositionAt(dataStream(), offset)?.inTable === true)),
  }

  defer(replaceDocHtmlConverter(univer, (html) => {
    const { content, lostImages, cellImages } = readPasteHtml(html, reading)
    report.images += lostImages
    report.cellImages += cellImages
    return buildDocFragment(content) as Partial<IDocumentData>
  }))
  /** 清洗之后什么也不剩的。到命令执行前再看正文就晚了：没有文字选区时（选中了整行、整张表格），SDK 在清洗之后还会给它补一个段落结尾 */
  const emptied = new WeakSet<object>()
  defer(hookDocClipboard(univer, {
    beforePaste: (pasted, data) => {
      const cleaned = cleanPaste(pasted, data, reading, report)
      if (cleaned.dataStream === '')
        emptied.add(cleaned)
      return cleaned
    },
    copied: shiftCopiedCells,
  }))
  const pastesHere = (event: { readonly id: string, readonly params?: unknown }): boolean => event.id === INNER_PASTE && (event.params as { readonly unitId?: string } | undefined)?.unitId === unitId
  defer(univerAPI.addEvent(univerAPI.Event.BeforeCommandExecute, (event) => {
    const { doc } = (event.params ?? {}) as { readonly doc?: Partial<IDocumentData> }
    if (pastesHere(event) && doc?.body !== undefined && emptied.has(doc.body))
      event.cancel = true
  }))
  defer(univerAPI.addEvent(univerAPI.Event.CommandExecuted, (event) => {
    if (!entering && pastesHere(event))
      say(true)
  }))

  defer(undoBrokenDocPaste(univer, unitId, () => {
    report.undone = true
    if (!entering)
      say(false)
  }))

  /** 交给 SDK 去做，做完之后说明 */
  const settle = async (paste: () => Promise<boolean>): Promise<boolean> => {
    report = newPasteReport()
    said = undefined
    entering = true
    let done = false
    try {
      done = await paste()
    }
    catch (error) {
      reportError(error)
    }
    entering = false
    say(done)
    return done
  }

  defer(interceptDocPaste(univer, async (payload, next) => {
    const { files, text = '', internalJson = '' } = payload
    // 只有元信息的 HTML 不算：SDK 有 HTML 就不看纯文本
    const html = pasteHtmlWorthReading(payload.html ?? '') ? payload.html ?? '' : ''
    const empty = html === '' && text === '' && internalJson === ''
    if (empty && files.length === 0)
      return next(payload)
    if (payload.mode !== 'text' && images !== undefined && pastesOnlyFiles(payload)) {
      images.insertFiles('paste', files)
      return true
    }
    if (empty) {
      notify(DOC_PASTE_TEXTS.nothing)
      return false
    }
    // 有能当正文的内容时不要文件：Word、WPS、表格软件会同时放一张整体的预览图
    const content = { ...payload, html, files: [] }
    // “仅保留文本”只收文字，不用上传
    const inline = payload.mode === 'text' || images === undefined || internalJson !== '' ? undefined : inlineImages(html, reading.intoCell())
    if (images === undefined || inline === undefined)
      return settle(async () => next(content))
    // 上传期间正文改过、光标动过就不贴，请用户再粘贴一次。只改了格式的也算：选区与文字都没变，贴上去会盖掉刚改的
    const selected = docSelectionKey(univer, unitId)
    let edited = false
    const stop = onDocBodyChange(univer, unitId, () => {
      edited = true
    })
    // 当即交回、不等上传：右键那条路上，SDK 的命令还没结束时，别的修改会被算到它名下
    void images.uploadThen(inline.files, async (uploaded) => {
      if (edited || docSelectionKey(univer, unitId) !== selected) {
        notify(DOC_PASTE_TEXTS.moved)
        return false
      }
      const replaced = inline.replace(uploaded)
      // 另带的完整片段里还是原来的地址
      return settle(async () => next({ ...content, html: uploaded.some(image => image !== undefined) ? dropDocFragment(replaced) : replaced }))
    }).finally(stop)
    return true
  }))
  return cleanup.run
}
