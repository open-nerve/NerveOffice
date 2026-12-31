// 文字文档的表格守卫（M6-P3 S4 spec §4.3，P3 设计 §3.6；计划书 §4.3“单元格里不放图片、不嵌套表格”由平台在客户端落实）。
// 与入口守卫一样在执行前取消（Facade 的 BeforeCommandExecute）并说明；只在编辑时装，排在入口守卫之后，事件已被取消时不再判（doc-editor.ts）。
// 判定是纯函数：按命令的参数、正文（dataStream 与图片等块的位置）、选区与段落菜单设下的插入位置，交回要说的话与取消之后要做的事。
// 位置按 doc@1 的表格控制符判定（doc-structure.ts 的 docPositionAt），只判主正文（segmentId 为空）：页眉页脚在产品里没有开放（入口守卫取消），
// 参数指向页眉页脚时放行，交给 SDK。偏移的语义照 SDK 各命令的写法（行号是 1.0.1 安装包 lib/es/index.js 的；docs-ui 的按打上 M6-P3 S4 全部补丁之后的安装文件）：
// - 建表格：位置取插入位置（DocContentInsertService，段落把手的菜单设下），没有才取选区的开始；开头的 0 在文档以空段落开头时规范为 1
//   （docs-ui 的 CreateDocTableCommand，:10946 起；normalizeTableInsertOffset，:10928）。SDK 在表格里、块里与图片的起点都静默不建
//   （canInsertTableAtOffset，:10931）；块（blockRanges）doc@1 造不出来，不判。取消时清掉插入位置，否则留给下一条不带选区的命令（S4 的诊断）；
// - 图片锚点的挪动：偏移夹到 dataStream.length - 2，新的 \b 落在原来这个偏移的字符之前；偏移等于原锚点或原锚点加 1 时锚点不动
//   （docs-drawing-ui 的 getDeleteAndInsertCustomBlockActions，:2209）。拖动时图片对象已跟着鼠标挪了，取消之后请 SDK 重画（调用处执行
//   同一条命令、只带 needRefreshDrawings，那一路不改文档）；
// - 浮动图片的缩放、旋转与拖动是同一条命令，SDK 每次都按左上角落在哪里重新认锚点（docs-drawing-ui 的 _getDrawingAnchor，:3381）。图片会压在表格上：
//   表格上面的图片改成四周型就是这样，缩放、旋转时认进了单元格。那不是往表格里放，锚点留在原处，不取消（M6-P6）；
// - 正在裁剪的图片，拖它是换框里露出哪一块，不挪锚点，也执行同样的两条命令：不判，由 internal-api/image-crop-frame.ts 不让它写（M6-P6）；
// - 改为内联：只改版式，锚点不动（docs-drawing 的 update-doc-drawing-wrapping-style，:528）；
// - 段落拖动：范围与目标夹到正文之内，目标落在范围之内时 SDK 什么也不做（docs-ui 的 MoveDocBlockCommand 与 buildMoveDocBlockActions，:9250 起）。
//   界面上的拖动有校验、拖不进单元格，命令这一层不查（S4 spec §4.5）。
// 插入图片不在这里判（M6-P4 S4）：平台自己的流程在打开文件框之前、写进文档之前各判一次（doc-images/）
import type { IDisposable } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'
import type { GuardedCommand } from './entry-guards.ts'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { docPositionAt } from '../doc-structure.ts'
import { DOC_IMAGE_IN_TABLE_MESSAGE, DOC_NESTED_TABLE_MESSAGE, DOC_TABLE_BESIDE_IMAGE_MESSAGE } from './doc-locale.ts'

/** 守卫的命令（出处是 1.0.1 安装包里 lib/es/index.js 的行号） */
export const DOC_TABLE_GUARDED_COMMANDS: readonly GuardedCommand[] = [
  { id: 'doc.operation.create-table', source: 'docs-ui :11529（打开插入表格的对话框；确定时执行下一条）' },
  { id: 'doc.command.create-table', source: 'docs-ui :10946（插入表格；空段落的段落把手菜单直接执行，默认 3 行 5 列；对话框确定时由上一条执行）' },
  { id: 'doc.command.move-inline-drawing', source: 'docs-drawing-ui :2403（拖动内联图片）' },
  { id: 'doc.command.transform-non-inline-drawing', source: 'docs-drawing-ui :2454（拖动浮动图片，锚点随之挪动）' },
  { id: 'doc.command.update-doc-drawing-wrapping-style', source: 'docs-drawing :529（改环绕方式，图片面板）' },
  { id: 'doc.command.move-block', source: 'docs-ui :9250（段落拖动）' },
]

/** 请 SDK 重画这份文档的图片：拖动内联图片的命令只带 unitId 与 needRefreshDrawings 时只刷新图片、不改文档（docs-drawing-ui :2421），守卫放行 */
export const DOC_REDRAW_DRAWINGS_COMMAND = 'doc.command.move-inline-drawing'

const CREATE_TABLE: ReadonlySet<string> = new Set(['doc.operation.create-table', 'doc.command.create-table'])
const TRANSFORM_DRAWING = 'doc.command.transform-non-inline-drawing'
const MOVE_DRAWING: ReadonlySet<string> = new Set(['doc.command.move-inline-drawing', TRANSFORM_DRAWING])
const WRAPPING_STYLE = 'doc.command.update-doc-drawing-wrapping-style'
const MOVE_BLOCK = 'doc.command.move-block'
const GUARDED_IDS: ReadonlySet<string> = new Set(DOC_TABLE_GUARDED_COMMANDS.map(guarded => guarded.id))

/** 尺寸（像素）、角度（度）差得比这还少就算没有变：换算的误差 */
const SAME = 0.05

/** docs-drawing 的环绕方式里的内联（TextWrappingStyle.INLINE） */
const INLINE = 'inline'
const PARAGRAPH = '\r'

/** 判定用到的正文：dataStream 与图片等块的位置（Facade 的 FDocument.getBody() 交回的正文满足它） */
export interface DocTableGuardBody {
  readonly dataStream: string
  readonly customBlocks?: readonly { readonly startIndex: number, readonly blockId: string }[]
}

/** 段落菜单设下的插入位置（internal-api 的 peekDocInsertPosition 交回的） */
export interface DocTableGuardInsertPosition {
  readonly start: number
  readonly segmentId: string
}

/** 判定时的现场：各项在要用时才读（只看插入位置也要先取走再放回） */
export interface DocTableGuardScene {
  readonly unitId: string
  readonly body: () => DocTableGuardBody | undefined
  /** 正文里主选区的开始；没有选区或在页眉页脚里时为 undefined */
  readonly selectionStart: () => number | undefined
  readonly insertPosition: () => DocTableGuardInsertPosition | undefined
}

/** 取消时要说的话与之后要做的事 */
export interface DocTableGuardVerdict {
  readonly message: string
  /** 清掉段落菜单设下的插入位置 */
  readonly clearInsertPosition: boolean
  /** 请 SDK 重画这份文档的图片（被拖动的图片回到原处） */
  readonly redrawDrawings: boolean
}

type Params = Readonly<Record<string, unknown>>

function record(value: unknown): Params | undefined {
  return typeof value === 'object' && value !== null ? value as Params : undefined
}

function integer(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) ? value : undefined
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

function inTable(body: DocTableGuardBody, offset: number): boolean {
  return docPositionAt(body.dataStream, offset)?.inTable === true
}

function anchorOf(body: DocTableGuardBody, drawingId: unknown): number | undefined {
  return typeof drawingId === 'string' ? body.customBlocks?.find(block => block.blockId === drawingId)?.startIndex : undefined
}

function cancel(message: string, after: Partial<Pick<DocTableGuardVerdict, 'clearInsertPosition' | 'redrawDrawings'>> = {}): DocTableGuardVerdict {
  return { message, clearInsertPosition: after.clearInsertPosition ?? false, redrawDrawings: after.redrawDrawings ?? false }
}

/** 插入类命令用的位置：插入位置优先（SDK 的命令先取它），没有时取选区的开始；插入位置在页眉页脚里时为 undefined */
function insertionOffset(scene: DocTableGuardScene): number | undefined {
  const insert = scene.insertPosition()
  if (insert !== undefined)
    return insert.segmentId === '' ? insert.start : undefined
  return scene.selectionStart()
}

function createTableVerdict(scene: DocTableGuardScene): DocTableGuardVerdict | undefined {
  const body = scene.body()
  const position = insertionOffset(scene)
  if (body === undefined || position === undefined)
    return undefined
  const offset = position === 0 && body.dataStream.charAt(0) === PARAGRAPH ? 1 : position
  if (inTable(body, offset))
    return cancel(DOC_NESTED_TABLE_MESSAGE, { clearInsertPosition: true })
  if (body.customBlocks?.some(block => block.startIndex === offset) === true)
    return cancel(DOC_TABLE_BESIDE_IMAGE_MESSAGE, { clearInsertPosition: true })
  return undefined
}

/** 这一次挪动会把图片的锚点挪进单元格：交回原来的锚点；不会时交回 undefined */
function anchorMovedIntoTable(params: Params, scene: DocTableGuardScene): number | undefined {
  const offset = integer(params.offset)
  if (params.unitId !== scene.unitId || (params.segmentId ?? '') !== '' || offset === undefined)
    return undefined
  const body = scene.body()
  if (body === undefined)
    return undefined
  const anchor = anchorOf(body, record(params.drawing)?.drawingId)
  const target = Math.min(body.dataStream.length - 2, offset)
  return anchor === undefined || target === anchor || target === anchor + 1 || !inTable(body, target) ? undefined : anchor
}

/** “只要重画”只有内联的那一条认得；浮动图片的带着它也照样移动 */
function moveDrawingVerdict(commandId: string, params: Params, scene: DocTableGuardScene): DocTableGuardVerdict | undefined {
  if (commandId === DOC_REDRAW_DRAWINGS_COMMAND && params.needRefreshDrawings === true)
    return undefined
  return anchorMovedIntoTable(params, scene) === undefined ? undefined : cancel(DOC_IMAGE_IN_TABLE_MESSAGE, { redrawDrawings: true })
}

/** 图片的宽、高、角度；看不懂时为 undefined */
function shapeOf(docTransform: unknown): readonly [number, number, number] | undefined {
  const { size, angle = 0 } = record(docTransform) ?? {}
  const { width, height } = record(size) ?? {}
  return typeof width === 'number' && typeof height === 'number' && typeof angle === 'number' ? [width, height, angle] : undefined
}

/** 缩放、旋转左上角压在表格上的浮动图片：交回原来的锚点，照它执行；拖动与别的都交回 undefined */
export function keptImageAnchor(commandId: string, params: unknown, scene: DocTableGuardScene): number | undefined {
  const values = record(params)
  if (commandId !== TRANSFORM_DRAWING || values === undefined)
    return undefined
  const [before, after] = [shapeOf(record(values.drawing)?.docTransform), shapeOf(values.docTransform)]
  const changed = before !== undefined && after !== undefined && after.some((value, index) => Math.abs(value - (before[index] ?? value)) > SAME)
  return changed ? anchorMovedIntoTable(values, scene) : undefined
}

function wrappingStyleVerdict(params: Params, scene: DocTableGuardScene): DocTableGuardVerdict | undefined {
  if (params.wrappingStyle !== INLINE || params.unitId !== scene.unitId || !Array.isArray(params.drawings))
    return undefined
  const body = scene.body()
  if (body === undefined)
    return undefined
  const anchored = (params.drawings as readonly unknown[]).some((drawing) => {
    const anchor = anchorOf(body, record(drawing)?.drawingId)
    return anchor !== undefined && inTable(body, anchor)
  })
  return anchored ? cancel(DOC_IMAGE_IN_TABLE_MESSAGE) : undefined
}

function moveBlockVerdict(params: Params, scene: DocTableGuardScene): DocTableGuardVerdict | undefined {
  const source = record(params.sourceRange)
  const from = integer(source?.startOffset)
  const to = integer(source?.endOffset)
  const targetOffset = integer(params.targetOffset)
  // 没有 unitId、写成空串的，SDK 都取当前文档
  const elsewhere = params.unitId !== undefined && params.unitId !== '' && params.unitId !== scene.unitId
  if (elsewhere || from === undefined || to === undefined || targetOffset === undefined)
    return undefined
  const body = scene.body()
  if (body === undefined)
    return undefined
  const length = body.dataStream.length
  const start = clamp(from, 0, length)
  const end = clamp(to, start, length)
  const target = clamp(targetOffset, 0, length)
  if (start === end || (target >= start && target <= end) || !inTable(body, target))
    return undefined
  if (body.dataStream.slice(start, end).includes(DOC_TABLE_TOKENS.tableStart))
    return cancel(DOC_NESTED_TABLE_MESSAGE)
  if (body.customBlocks?.some(block => block.startIndex >= start && block.startIndex < end) === true)
    return cancel(DOC_IMAGE_IN_TABLE_MESSAGE)
  return undefined
}

/** 这条命令要不要取消，取消时说什么、之后做什么：放行的交回 undefined */
export function docTableGuardVerdict(commandId: string, params: unknown, scene: DocTableGuardScene): DocTableGuardVerdict | undefined {
  if (CREATE_TABLE.has(commandId))
    return createTableVerdict(scene)
  const values = record(params)
  if (values === undefined)
    return undefined
  if (MOVE_DRAWING.has(commandId))
    return moveDrawingVerdict(commandId, values, scene)
  if (commandId === WRAPPING_STYLE)
    return wrappingStyleVerdict(values, scene)
  if (commandId === MOVE_BLOCK)
    return moveBlockVerdict(values, scene)
  return undefined
}

export interface DocTableGuardOptions {
  /** 这份文档的 unitId */
  readonly unitId: string
  /** 正文（每次判定时现读；文档还没建好时为 undefined） */
  readonly body: () => DocTableGuardBody | undefined
  /** 正文里主选区的开始 */
  readonly selectionStart: () => number | undefined
  /** 段落菜单设下的插入位置：只看与清掉 */
  readonly insertPosition: { readonly peek: () => DocTableGuardInsertPosition | undefined, readonly clear: () => void }
  /** 这张图片的裁剪框开着没有 */
  readonly cropping: (drawingId: string) => boolean
  /** 取消之后说明原因（调用处显示：doc-editor.ts 经 Facade 的 showMessage） */
  readonly notify: (message: string) => void
  /** 请 SDK 重画这份文档的图片（调用处执行 doc.command.move-inline-drawing，只带 needRefreshDrawings） */
  readonly redrawDrawings: () => void
}

/** 装上守卫：交回的 dispose 退订，可以重复调用 */
export function installDocTableGuards(univerAPI: FUniver, options: DocTableGuardOptions): IDisposable {
  const scene: DocTableGuardScene = {
    unitId: options.unitId,
    body: options.body,
    selectionStart: options.selectionStart,
    insertPosition: options.insertPosition.peek,
  }
  return univerAPI.addEvent(univerAPI.Event.BeforeCommandExecute, (event) => {
    if (event.cancel === true || !GUARDED_IDS.has(event.id))
      return
    const drawingId = record(record(event.params)?.drawing)?.drawingId
    if (MOVE_DRAWING.has(event.id) && typeof drawingId === 'string' && options.cropping(drawingId))
      return
    const anchor = keptImageAnchor(event.id, event.params, scene)
    if (anchor !== undefined) {
      (event.params as { offset: number }).offset = anchor
      return
    }
    const verdict = docTableGuardVerdict(event.id, event.params, scene)
    if (verdict === undefined)
      return
    event.cancel = true
    if (verdict.clearInsertPosition)
      options.insertPosition.clear()
    options.notify(verdict.message)
    // 重画要在这次执行收尾之后：在执行前的回调里再执行命令，会嵌在被取消的这一次里面
    if (verdict.redrawDrawings)
      queueMicrotask(options.redrawDrawings)
  })
}
