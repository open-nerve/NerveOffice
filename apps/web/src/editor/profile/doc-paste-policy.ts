// 文字文档的粘贴只收纯文本（M6-P2 S5 spec §6，P2 的过渡期，M6-P4 换成粘贴清洗）：经 docs-ui 剪贴板服务的钩子（internal-api 的
// IDocClipboardService，已登记）。
// - onBeforePaste：要粘贴的正文换成只有文字与分段的一份（plainTextBody，纯函数）。样式、编号、链接、图片、表格、分节都去掉，
//   上下文里的 drawings 一并去掉：不会把第三方地址的图片放进文档，也就不会去读它（A19）。粘贴选项（1.0.1 粘贴之后的弹窗）切换方式时
//   SDK 重新粘贴，照样经过这里；
// - onBeforePasteImage：交回 null，SDK 不收粘贴的图片文件（图片输入在 M6-P4）。
// 不用 SDK 的纯文本路径（BuildTextUtils.transform.fromPlainText）：它把像网址的一行变成链接，链接的地址却是整段粘贴的文字
// （1.0.1 core 的 lib/es/index.js:17142 起；M0-P5 的粘贴清洗为此另改地址）。
// 装的时机（doc-editor.ts）：创建文档之后（剪贴板服务由 docs-ui 在文档插件启动时提供），随编辑器销毁时摘掉
import type { IDisposable, IDocumentBody, IParagraph, Univer } from '@univerjs/core'
import type { IDocClipboardPasteContext } from '@univerjs/docs-ui'
import { IDocClipboardService } from '../internal-api/common-ui.ts'
import { injectorOf } from '../internal-api/common.ts'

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

/** 上下文里随正文一起粘贴的图片：去掉（正文里已经没有引用它们的自定义块） */
function dropDrawings(context: IDocClipboardPasteContext): void {
  delete context.documentData.drawings
  delete context.documentData.drawingsOrder
}

/** 挂上钩子；交回的 dispose 摘掉它，可以重复调用 */
export function installDocPastePolicy(univer: Univer): IDisposable {
  return injectorOf(univer).get(IDocClipboardService).addClipboardHook({
    onBeforePaste: (body, context) => {
      dropDrawings(context)
      return plainTextBody(body)
    },
    onBeforePasteImage: async () => null,
  })
}
