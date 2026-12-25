// 链接的写法（M6-P4 S3 spec §3；doc-links/link-policy.ts 用）：拼出 doc.mutation.rich-text-editing 要的 actions，只用 core 公开的 TextX、JSONX。
// 不用 SDK 的添加、修改与取消三条命令的写法（docs-hyper-link-ui 的 docs.command.*-hyper-link）：
// - 添加：选区碰到旧链接时，SDK 把旧链接整条换成新的；这里只换选中的几个字，没选中的部分留着原来的地址；
// - 修改：SDK 连文字一起重写，只留第一种样式；这里只改地址时不动文字；
// - 取消：给链接中间的字改过格式之后，正文里连着几截 rangeId 相同的区间，SDK 只去掉第一截；这里按整条去掉。
// 保留动作带上 customRanges 时，SDK 先在两端把区间拆开，再把落在里面的整个换掉（core 的 updateCustomRanges），所以给空的就是去掉
import type { ITextStyle, JSONXActions, TextXAction } from '@univerjs/core'
import { CustomRangeType, generateRandomId, JSONX, TextXActionType, UpdateDocsAttributeType } from '@univerjs/core'

/** 正文里的一段：[start, end) */
export interface DocTextSpan {
  readonly start: number
  readonly end: number
}

/** 换上去的文字：url 是规范写法，style 是文字的样式（没有时照段落的） */
export interface LinkedText {
  readonly text: string
  readonly url: string
  readonly style?: ITextStyle | undefined
}

/** 一条覆盖 length 个字的链接（下标是这一段里的） */
function linkRange(rangeId: string, url: string, length: number): { rangeId: string, rangeType: CustomRangeType, startIndex: number, endIndex: number, properties: { url: string } } {
  return { rangeId, rangeType: CustomRangeType.HYPERLINK, startIndex: 0, endIndex: length - 1, properties: { url } }
}

function bodyEdit(textX: TextXAction[]): JSONXActions {
  return JSONX.getInstance().editOp(textX, ['body'])
}

/**
 * 给几段文字写上同一个地址，文字与样式不动；url 为 undefined 时去掉链接。spans 按先后、互不重叠。
 * 几段用同一个 rangeId：SDK 执行时按先后写成 id、id$1……（mergeContinuousRanges），以后去掉中间的换段时能合回一条
 */
export function linkDocText(spans: readonly DocTextSpan[], url: string | undefined): JSONXActions {
  const id = generateRandomId()
  const textX: TextXAction[] = []
  let cursor = 0
  for (const { start, end } of spans) {
    if (start > cursor)
      textX.push({ t: TextXActionType.RETAIN, len: start - cursor })
    textX.push({
      t: TextXActionType.RETAIN,
      len: end - start,
      body: { dataStream: '', customRanges: url === undefined ? [] : [linkRange(id, url, end - start)] },
      coverType: UpdateDocsAttributeType.COVER,
    })
    cursor = end
  }
  return bodyEdit(textX)
}

/** 把一段文字换成带链接的文字；start 等于 end 时是插入 */
export function replaceWithDocLink({ start, end }: DocTextSpan, { text, url, style }: LinkedText): JSONXActions {
  const textX: TextXAction[] = []
  if (start > 0)
    textX.push({ t: TextXActionType.RETAIN, len: start })
  textX.push({
    t: TextXActionType.INSERT,
    len: text.length,
    body: {
      dataStream: text,
      customRanges: [linkRange(generateRandomId(), url, text.length)],
      ...(style === undefined ? {} : { textRuns: [{ st: 0, ed: text.length, ts: structuredClone(style) }] }),
    },
  })
  if (end > start)
    textX.push({ t: TextXActionType.DELETE, len: end - start })
  return bodyEdit(textX)
}
