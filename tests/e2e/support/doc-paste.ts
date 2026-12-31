// 文字文档粘贴用例的小助手（specs/doc-editor/paste.spec.ts，M6-P4 S6）：样本、剪贴板的替身、把正文写成一行行文字、粘贴之后的“粘贴选项”。
// 剪贴板用替身：无头 WebKit 读不了系统剪贴板（M0-P3 报告 §5.2）。从真实的软件复制在 S7 的样本与人工核对里
import type { Page } from '@playwright/test'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { docCommandMark, docCommands, waitForDocCommand } from './doc-probe.ts'
import { expect } from './fixtures.ts'
import { pressUniverShortcut } from './keyboard.ts'

/** 单元测试与这里共用的样本（按真实剪贴板的结构编的） */
export type PasteSample = 'web-article' | 'web-news' | 'google-docs' | 'wps' | 'word-mac' | 'word-win' | 'malicious'

export async function pasteSample(name: PasteSample): Promise<string> {
  return readFile(new URL(`../../../apps/web/src/editor/doc-paste/samples/${name}.html`, import.meta.url), 'utf8')
}

/** 剪贴板里的内容 */
export interface Copied {
  readonly html: string
  readonly text: string
}

declare global {
  interface Window {
    /** 写剪贴板停在半路时，放行它（holdCopying） */
    __releaseCopying?: () => void
    /** 剪贴板替身里现在的内容（recordClipboard） */
    __copied?: { html: string, text: string }
  }
}

/**
 * 从现在起复制出去的都记在页面上。与真实的浏览器一样只收网页内容、纯文字与 PNG：别的类型（SDK 的内部片段）拒绝，SDK 随后改写不带它的一份，
 * 片段在网页内容的注释里
 */
export async function recordClipboard(page: Page): Promise<void> {
  await page.evaluate(() => {
    const read = async (item: ClipboardItem | undefined, type: string): Promise<string> => item?.types.includes(type) === true ? (await item.getType(type)).text() : ''
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      write: async ([item]: readonly ClipboardItem[]) => {
        const refused = item?.types.find(type => !['text/plain', 'text/html', 'image/png'].includes(type))
        if (refused !== undefined)
          throw new DOMException(`Type ${refused} not supported on write.`, 'NotAllowedError')
        window.__copied = { html: await read(item, 'text/html'), text: await read(item, 'text/plain') }
      },
      writeText: async (text: string) => {
        window.__copied = { html: '', text }
      },
      read: async () => [],
      readText: async () => '',
    } })
  })
}

/** 剪贴板的替身，复制出去的再读得回来：从菜单粘贴时 SDK 从浏览器的剪贴板接口读。给了 content 时一开始就有它。只收纯文字与网页内容，同真实的浏览器 */
export async function liveClipboard(page: Page, content?: Copied): Promise<void> {
  await recordClipboard(page)
  await page.evaluate((content) => {
    if (content !== undefined)
      window.__copied = content
    const kinds = (): Readonly<Record<string, string>> => Object.fromEntries(Object.entries({ 'text/html': window.__copied?.html ?? '', 'text/plain': window.__copied?.text ?? '' }).filter(([, value]) => value !== ''))
    Object.assign(navigator.clipboard, {
      read: async () => [{ types: Object.keys(kinds()), getType: async (type: string) => new Blob([kinds()[type] ?? ''], { type }) }],
      readText: async () => window.__copied?.text ?? '',
    })
  }, content)
}

/** 从这时起写剪贴板都被拒绝，同没有授权的浏览器（先装上替身） */
export async function refuseCopying(page: Page): Promise<void> {
  await page.evaluate(() => {
    const refuse = async (): Promise<never> => Promise.reject(new DOMException('没有授权', 'NotAllowedError'))
    Object.assign(navigator.clipboard, { write: refuse, writeText: refuse })
  })
}

/** 下一次写剪贴板停在半路（先装上替身）。started 等到它开始写，release 放行 */
export async function holdCopying(page: Page): Promise<{ readonly started: () => Promise<void>, readonly release: () => Promise<void> }> {
  await page.evaluate(() => {
    delete window.__releaseCopying
    const { clipboard } = navigator
    const write = clipboard.write.bind(clipboard)
    Object.assign(clipboard, { write: async (items: ClipboardItems) => {
      Object.assign(clipboard, { write })
      await new Promise<void>((resolve) => {
        window.__releaseCopying = resolve
      })
      await write(items)
    } })
  })
  return {
    started: async () => expect.poll(async () => page.evaluate(() => window.__releaseCopying !== undefined), { message: '开始写剪贴板' }).toBe(true),
    release: async () => page.evaluate(() => window.__releaseCopying?.()),
  }
}

/** 剪贴板替身里现在的文字；末尾的换行不算（SDK 复制整段时带上它） */
export async function copiedText(page: Page): Promise<string> {
  return page.evaluate(() => (window.__copied?.text ?? '').replace(/[\r\n]+$/, ''))
}

/** 复制现在选中的内容，交回剪贴板里的 */
export async function copySelected(page: Page): Promise<Copied> {
  await page.evaluate(() => {
    delete window.__copied
  })
  await pressUniverShortcut(page, 'C')
  await expect.poll(async () => page.evaluate(() => window.__copied !== undefined), { message: '复制出去了' }).toBe(true)
  return page.evaluate(() => window.__copied ?? { html: '', text: '' })
}

/** SDK 复制时放在网页内容注释里的完整片段：任何网页都能照这个写法往剪贴板里放一份，粘贴时 SDK 先用它 */
export function fragmentHtml(doc: object): string {
  const encoded = Buffer.from(JSON.stringify({ version: 1, kind: 'univer-doc-fragment', doc })).toString('base64')
  return `<html><body><!--StartFragment--><!--univer-doc-fragment:${encoded}--><p>网页自己的内容</p><!--EndFragment--></body></html>`
}

/** 粘贴的方式（粘贴之后浮在旁边的“粘贴选项”） */
export type PasteMode = '保留源格式' | '匹配目标格式' | '仅保留文本'

/** 点开“粘贴选项”，选另一种方式 */
export async function choosePasteMode(page: Page, mode: PasteMode): Promise<void> {
  await page.locator('[data-u-comp="rect-popup"]').getByRole('button', { name: '粘贴选项' }).click()
  const option = page.getByRole('menu').getByRole('menuitemcheckbox', { name: mode })
  await expect(option, `切换之前不是“${mode}”`).toHaveAttribute('aria-checked', 'false')
  await option.click()
}

/** 切换粘贴的方式：SDK 撤销之后按这种方式重新粘贴，等它做完 */
export async function switchPasteMode(page: Page, mode: PasteMode): Promise<void> {
  const mark = await docCommandMark(page)
  await choosePasteMode(page, mode)
  await waitForDocCommand(page, mark, { phase: 'executed', id: 'doc.command.change-paste-mode' })
  const executed = (await docCommands(page, mark)).filter(command => command.phase === 'executed').map(command => command.id)
  expect(executed, `${mode}：撤销之后重新粘贴了`).toEqual(expect.arrayContaining(['univer.command.undo', 'doc.command.inner-paste']))
}

interface Outlined {
  readonly dataStream: string
  readonly paragraphs?: readonly { readonly startIndex: number, readonly paragraphStyle?: { readonly namedStyleType?: number }, readonly bullet?: { readonly listType: string, readonly nestingLevel: number, readonly startNumber?: number } }[]
}

const { tableStart, tableEnd, rowStart, rowEnd, cellStart, cellEnd } = DOC_TABLE_TOKENS
/** 数据流里的标记写成看得见的样子：格与格之间 |，行的开头 ┆，图片 [图] */
const SHOWN: Readonly<Record<string, string>> = { [tableStart]: '', [tableEnd]: '', [rowStart]: '┆', [rowEnd]: '', [cellStart]: '|', [cellEnd]: '', '\n': '', '\b': '[图]' }

/** 正文 [from, to) 里的各段，一段一行：标题写“H1”，编号写“种类@层级”，单元格的第一段前面有 |，一行的第一格前面另有 ┆ */
export function outline({ dataStream, paragraphs = [] }: Outlined, from = 0, to = dataStream.length): string[] {
  const styles = new Map(paragraphs.map(paragraph => [paragraph.startIndex, paragraph]))
  const lines: string[] = []
  let line = ''
  for (let index = from; index < to; index += 1) {
    const char = dataStream.charAt(index)
    if (char !== '\r') {
      line += SHOWN[char] ?? char
      continue
    }
    const { paragraphStyle, bullet } = styles.get(index) ?? {}
    const heading = (paragraphStyle?.namedStyleType ?? 1) - 3
    const marks = [...(heading > 0 ? [`H${heading}`] : []), ...(bullet === undefined ? [] : [`${bullet.listType}@${bullet.nestingLevel}${bullet.startNumber === undefined ? '' : `=${bullet.startNumber + 1}`}`])]
    const [cell = ''] = /^[┆|]*/.exec(line) ?? []
    lines.push(`${cell}${marks.length === 0 ? '' : `${marks.join(' ')} `}${line.slice(cell.length)}`)
    line = ''
  }
  return line === '' ? lines : [...lines, line]
}
