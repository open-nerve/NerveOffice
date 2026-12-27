// 正文只留文字与分段的一份（M6-P2 S5 起，M6-P4 S6 由 profile/doc-paste-policy.ts 挪来）：粘贴的内容读不通、或拼出来过不了 SDK 的结构检查时用
// （paste-clean.ts）。不用 SDK 的纯文本路径（BuildTextUtils.transform.fromPlainText）：它把像网址的一行变成链接，链接的地址却是整段文字（UR-015）
import type { IDocumentBody, IParagraph } from '@univerjs/core'

/** 段落的结尾（core 的 DataStreamTreeTokenType.PARAGRAPH） */
const PARAGRAPH = '\r'
/** 制表符：是文字，留下 */
const TAB = '\t'

/**
 * 正文里留下的字符：普通文字（码位不小于空格）与制表符。dataStream 里小于空格的其余字符都是结构的标记，去掉：
 * 分节 \n、表格的六种标记、分栏组与栏的标记、块与区间的标记、分栏 \v、分页 \f、自定义块（图片）\b、文末 \0
 */
function isText(char: string): boolean {
  return char === TAB || char >= ' '
}

/**
 * 粘贴的正文换成纯文本：只留文字与分段，没有格式、链接、图片、表格与分节。每个段落只带原来的 id（1.0.1 的段落项必须有 id；
 * SDK 粘贴时给每段重新分配，cloneBodyWithFreshParagraphIds），不带样式与编号；原来没有段落项的段落标记照原样留下、不补段落项。
 * 不改传入的正文；位置按 UTF-16 计，与 SDK 相同
 */
export function plainTextBody(body: IDocumentBody): IDocumentBody {
  const paragraphIds = new Map((body.paragraphs ?? []).map(paragraph => [paragraph.startIndex, paragraph.paragraphId]))
  let dataStream = ''
  const paragraphs: IParagraph[] = []
  /** 当前字符在原来正文里的位置 */
  let at = 0
  for (const char of body.dataStream) {
    if (char === PARAGRAPH) {
      const paragraphId = paragraphIds.get(at)
      if (paragraphId !== undefined)
        paragraphs.push({ startIndex: dataStream.length, paragraphId })
      dataStream += PARAGRAPH
    }
    else if (isText(char)) {
      dataStream += char
    }
    at += char.length
  }
  return { dataStream, paragraphs }
}
