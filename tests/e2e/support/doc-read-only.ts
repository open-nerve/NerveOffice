// 文字文档只读用例共用的部分（M6-P2 S5 spec §11；specs/doc-editor/read-only.spec.ts 与 guards.spec.ts）：
// - 场景：系统管理员建团队空间，作者是空间管理员（能编辑），查看者是查看者；作者在空间里有一份写好 E2E 样本（support/doc-samples.ts）的文字文档；
// - M0 的 8 个入口（与页面自检共用的清单与预期，apps/web/src/editor/testing/doc-read-only-entries.ts）：界面 4 个怎么按在这里，Facade 4 个
//   经探针调用。每项都等到确定的信号再比较，不用固定时长的等待：命令执行完、被平台的守卫取消、被 SDK 的文档权限拒绝，
//   或者 SDK 在发出命令之前就拒绝（这时之后按一下右方向键，等光标移动的操作执行完：按键按先后处理，粘贴已经处理完）；
// - 只读时逐项试（expectDocEntriesUnchanged）与能编辑时的对照（expectDocEntriesChange）。
// 用到探针（只在测试构建里）：调用方的用例打上 @test-build
import type { Page } from '@playwright/test'
import type { DocEntryOutcome, DocEntryOutcomes } from '../../../apps/web/src/editor/testing/doc-read-only-entries.ts'
import type { SnapshotFor, TestUser } from './database.ts'
import { DOC_FACADE_ENTRIES, DOC_UI_OUTCOMES } from '../../../apps/web/src/editor/testing/doc-read-only-entries.ts'
import { createDocDocument, createTeamSpace, createUser } from './database.ts'
import { docCommandMark, docCommands, docContentOf, docSnapshot, expectDocUnchanged, focusDoc, runDocFacade, setDocSelection, waitForDocCommand } from './doc-probe.ts'
import { DOC_SAMPLE_SPOTS } from './doc-samples.ts'
import { expect, test } from './fixtures.ts'
import { pressUniverShortcut } from './keyboard.ts'

export interface DocScene {
  readonly author: TestUser
  readonly viewer: TestUser
  readonly spaceId: string
  /** 写好样本的文字文档 */
  readonly documentId: string
}

/** 系统管理员建团队空间，作者是空间管理员，查看者是查看者；作者在空间里有一份写好样本的文字文档（snapshotFor 省略时是 docSampleFor） */
export async function docScene(prefix: string, snapshotFor?: SnapshotFor): Promise<DocScene> {
  const admin = await createUser(`${prefix}-admin`, '系统管理员', { systemRole: 'admin' })
  const author = await createUser(`${prefix}-author`, '作者')
  const viewer = await createUser(`${prefix}-viewer`, '查看者')
  const space = await createTeamSpace('文字文档样本', admin, [[author, 'admin'], [viewer, 'viewer']])
  const documentId = await createDocDocument(author, '文字文档样本', { spaceId: space.id, ...(snapshotFor === undefined ? {} : { snapshotFor }) })
  return { author, viewer, spaceId: space.id, documentId }
}

export type DocMode = 'read' | 'edit'

/** 没有命令可等的那种拒绝（refused）之后，按一下右方向键作为确定的信号：光标移动是操作，阅读时照常执行 */
const FLUSH_OPERATION = 'doc.operation.move-cursor'

/** 一步操作之后等到 outcome 的信号；refused 时另按右方向键，等它执行完，再核对这条命令没有出现 */
async function settle(page: Page, mark: number, outcome: DocEntryOutcome): Promise<void> {
  if ('executed' in outcome) {
    await waitForDocCommand(page, mark, { phase: 'executed', id: outcome.executed })
  }
  else if ('canceled' in outcome) {
    await waitForDocCommand(page, mark, { phase: 'before', id: outcome.canceled, canceled: true })
  }
  else if ('denied' in outcome) {
    // SDK 的文档权限在执行前的监听里抛错：探针记下执行前的那一条时，拒绝已经同步发生，之后不会有执行完的
    await waitForDocCommand(page, mark, { phase: 'before', id: outcome.denied, canceled: false })
    expect(await docCommands(page, mark), `${outcome.denied} 被拒绝，没有执行完`).not.toContainEqual(expect.objectContaining({ phase: 'executed', id: outcome.denied }))
  }
  else {
    const flush = await docCommandMark(page)
    await page.keyboard.press('ArrowRight')
    await waitForDocCommand(page, flush, { phase: 'executed', id: FLUSH_OPERATION })
    expect((await docCommands(page, mark)).map(command => command.id), `${outcome.refused} 在发出之前就被拒绝`).not.toContain(outcome.refused)
  }
}

/** 做一步操作，按打开的方式等到对应的信号 */
async function step(page: Page, mode: DocMode, act: () => Promise<unknown>, outcomes: DocEntryOutcomes): Promise<void> {
  const mark = await docCommandMark(page)
  await act()
  await settle(page, mark, outcomes[mode])
}

export interface DocEntry {
  readonly name: string
  readonly run: (page: Page, mode: DocMode) => Promise<void>
  /** 能编辑时也不改动：过渡期守卫取消（表格、图片） */
  readonly unchangedWhenEditable?: true
}

/** 复制两个字：复制在两种打开方式下都照常执行（阅读允许复制） */
const COPY: DocEntryOutcomes = { read: { executed: 'univer.command.copy' }, edit: { executed: 'univer.command.copy' } }

/** M0 的界面入口（U 类 4 项，spikes/m0/e2e/v09-read-mode.spec.ts 的 DOC_ENTRIES）：都在样本的正文段落里做，各有落笔的地方（DOC_SAMPLE_SPOTS） */
export const DOC_UI_ENTRIES: readonly DocEntry[] = [
  {
    name: '键入：正文段落里键入“新文字”',
    run: async (page, mode) => {
      await focusDoc(page)
      await setDocSelection(page, DOC_SAMPLE_SPOTS.typing, 0)
      await step(page, mode, async () => page.keyboard.type('新文字'), DOC_UI_OUTCOMES.typing)
    },
  },
  {
    name: '删除：正文段落里按退格',
    run: async (page, mode) => {
      await focusDoc(page)
      await setDocSelection(page, DOC_SAMPLE_SPOTS.delete, 3)
      await step(page, mode, async () => page.keyboard.press('Backspace'), DOC_UI_OUTCOMES.delete)
    },
  },
  {
    name: '粘贴：复制正文段落里的两个字，粘贴到前面',
    run: async (page, mode) => {
      await focusDoc(page)
      await setDocSelection(page, DOC_SAMPLE_SPOTS.copy, 0, 2)
      await step(page, mode, async () => pressUniverShortcut(page, 'C'), COPY)
      await setDocSelection(page, DOC_SAMPLE_SPOTS.paste, 0)
      // 粘贴由浏览器的 paste 事件触发：按系统的修饰键（support/keyboard.ts）
      await step(page, mode, async () => page.keyboard.press('ControlOrMeta+V'), DOC_UI_OUTCOMES.paste)
    },
  },
  {
    name: '加粗：选中正文段落里的两个字按 Ctrl/Cmd+B',
    run: async (page, mode) => {
      await focusDoc(page)
      await setDocSelection(page, DOC_SAMPLE_SPOTS.bold, 0, 2)
      await step(page, mode, async () => pressUniverShortcut(page, 'B'), DOC_UI_OUTCOMES.bold)
    },
  },
]

/** M0 的 Facade 入口（F 类 4 项）经探针调用：被守卫取消的不看调用的结局（取消之后仍去取结果的 Facade 方法可能抛错，runDocFacade），其余的调用不应该出错 */
export const DOC_PROBE_FACADE_ENTRIES: readonly DocEntry[] = DOC_FACADE_ENTRIES.map(entry => ({
  name: entry.name,
  run: async (page: Page, mode: DocMode) => step(page, mode, async () => {
    const result = await runDocFacade(page, entry.call)
    if (!('canceled' in entry[mode]))
      expect(result.error, `${entry.name}：调用不应该出错`).toBeUndefined()
  }, entry),
  ...(entry.unchangedWhenEditable === true ? { unchangedWhenEditable: true as const } : {}),
}))

/** M0 的 8 个入口 */
export const DOC_ENTRIES: readonly DocEntry[] = [...DOC_UI_ENTRIES, ...DOC_PROBE_FACADE_ENTRIES]

/** 只读时逐项试：每项之后内存里的内容都与 opened（打开时的快照）相同，没有改动文档的 mutation 执行 */
export async function expectDocEntriesUnchanged(page: Page, entries: readonly DocEntry[], opened: string): Promise<void> {
  for (const entry of entries) {
    await test.step(entry.name, async () => {
      const mark = await docCommandMark(page)
      await entry.run(page, 'read')
      await expectDocUnchanged(page, opened, mark, `${entry.name}：`)
    })
  }
}

/** 1×1 的 PNG（base64）：粘贴与拖放的图片文件 */
const PIXEL_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

/** 剪贴板或拖进来的内容：网页内容、纯文字、一张图片文件（各项可以只给一部分） */
export interface Transfer {
  readonly html?: string
  readonly text?: string
  readonly imageFile?: true
}

/**
 * 在拿到焦点的元素（SDK 的输入框，先 focusDoc）上派发一次合成的粘贴（同表格的 paste-images.spec.ts 的做法）：剪贴板里是 transfer 的内容。
 * 返回事件是否被页面处理（取消了浏览器的默认粘贴）
 */
export async function pasteIntoDoc(page: Page, transfer: Transfer): Promise<boolean> {
  return page.evaluate(({ html, text, imageFile, png }) => {
    const data = new DataTransfer()
    if (html !== undefined)
      data.setData('text/html', html)
    if (text !== undefined)
      data.setData('text/plain', text)
    if (imageFile === true)
      data.items.add(new File([Uint8Array.from(atob(png), char => char.charCodeAt(0))], 'paste.png', { type: 'image/png' }))
    const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
    document.activeElement?.dispatchEvent(event)
    return event.defaultPrevented
  }, { ...transfer, png: PIXEL_PNG })
}

/** 拖放落在哪里：文字文档的画布，或者拿到焦点的 SDK 输入框 */
export type DropTarget = 'canvas' | 'input'

/**
 * 在文字文档的画布或 SDK 的输入框上派发一次合成的拖放（dragenter、dragover、drop），拖进来的是 transfer 的内容。
 * 合成的事件没有浏览器的默认动作：这里核对的是 SDK 与平台对拖放的处理（SDK 1.0.1 的文字文档不处理 drop），从系统拖进来时浏览器的默认动作不在此列
 */
export async function dropOntoDoc(page: Page, target: DropTarget, transfer: Transfer): Promise<void> {
  await page.evaluate(({ target, html, text, imageFile, png }) => {
    const data = new DataTransfer()
    if (html !== undefined)
      data.setData('text/html', html)
    if (text !== undefined)
      data.setData('text/plain', text)
    if (imageFile === true)
      data.items.add(new File([Uint8Array.from(atob(png), char => char.charCodeAt(0))], 'drop.png', { type: 'image/png' }))
    const element = target === 'canvas' ? document.querySelector('canvas#univer-doc-main-canvas') : document.activeElement
    if (element === null)
      throw new Error(`拖放的目标不在页面上：${target}`)
    const rect = element.getBoundingClientRect()
    const init = { dataTransfer: data, bubbles: true, cancelable: true, clientX: rect.left + rect.width / 2, clientY: rect.top + Math.min(120, rect.height / 2) }
    for (const type of ['dragenter', 'dragover', 'drop'])
      element.dispatchEvent(new DragEvent(type, init))
  }, { target, ...transfer, png: PIXEL_PNG })
}

/** richTransfer 的文字，一段一行 */
export const RICH_LINES: readonly string[] = ['粗体链接', '格', '第二段', '大标题', '列表项']

/**
 * 带格式、链接、图片、表格、标题与列表的网页内容（粘贴与拖放共用）：图片与链接的地址在 origin（另一个源的目标服务）上，核对不会去读它；
 * 纯文字是它的文字与分段（RICH_LINES）
 */
export function richTransfer(origin: string): Required<Pick<Transfer, 'html' | 'text'>> {
  return {
    html: `<meta charset="utf-8"><p><b>粗体</b><a href="${origin}/paste-link">链接</a><img src="${origin}/paste-image.png" width="20" height="20"></p>`
      + '<table><tr><td>格</td></tr></table><p style="color: red; font-size: 30px">第二段</p><h1>大标题</h1><ul><li>列表项</li></ul>',
    text: RICH_LINES.join('\n'),
  }
}

/** 能编辑时的对照：每项确实改了内容（能编辑时也不改动的除外，它们同样不改），只读时的“没变”才不是空断言 */
export async function expectDocEntriesChange(page: Page, entries: readonly DocEntry[]): Promise<void> {
  for (const entry of entries) {
    await test.step(entry.name, async () => {
      const before = await docSnapshot(page)
      const mark = await docCommandMark(page)
      await entry.run(page, 'edit')
      if (entry.unchangedWhenEditable === true)
        await expectDocUnchanged(page, before, mark, `${entry.name}：能编辑时被过渡期守卫取消，`)
      else
        expect(docContentOf(await docSnapshot(page)), `${entry.name}：能编辑时确实改了内容`).not.toEqual(docContentOf(before))
    })
  }
}
