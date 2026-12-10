// 文字文档富文本粘贴只收纯文本（M6-P2 S5 spec §6，P2 的过渡期）：正文换成只有文字与分段的一份是纯函数；
// 钩子挂在 docs-ui 的剪贴板服务上（假的服务，jsdom 里起不来界面插件），真实的粘贴与粘贴选项由 E2E 核对（spec §11）
import type { IDocumentBody, Univer } from '@univerjs/core'
import type { IDocClipboardHook, IDocClipboardPasteContext } from '@univerjs/docs-ui'
import { describe, expect, it, vi } from 'vitest'
import { IDocClipboardService } from '../internal-api/common-ui.ts'
import { installDocPastePolicy, plainTextBody } from './doc-paste-policy.ts'

describe('粘贴的正文换成纯文本（纯函数）', () => {
  it('留下文字与分段：段落只带原来的 id（SDK 粘贴时另行分配），不带样式与编号，文字不带格式', () => {
    const body: IDocumentBody = {
      dataStream: '标题\r正文加粗\r',
      paragraphs: [
        { startIndex: 2, paragraphId: 'para_a', paragraphStyle: { namedStyleType: 2, horizontalAlign: 2 } },
        { startIndex: 7, paragraphId: 'para_b', bullet: { listId: 'list-1', listType: 'BULLET_LIST', nestingLevel: 0 } },
      ],
      textRuns: [{ st: 3, ed: 7, ts: { bl: 1 } }],
    }
    expect(plainTextBody(body)).toStrictEqual({ dataStream: '标题\r正文加粗\r', paragraphs: [{ startIndex: 2, paragraphId: 'para_a' }, { startIndex: 7, paragraphId: 'para_b' }] })
  })

  it('去掉链接（文字留下）与图片（连同它占的字符）', () => {
    const body: IDocumentBody = {
      dataStream: '见\b这里\r',
      paragraphs: [{ startIndex: 4, paragraphId: 'para_a' }],
      customRanges: [{ rangeId: 'link-1', rangeType: 0, startIndex: 2, endIndex: 3, properties: { url: 'https://third.example/x' } }],
      customBlocks: [{ startIndex: 1, blockId: 'image-1' }],
    }
    expect(plainTextBody(body)).toStrictEqual({ dataStream: '见这里\r', paragraphs: [{ startIndex: 3, paragraphId: 'para_a' }] })
  })

  it('去掉表格的结构，单元格里的段落照样分段', () => {
    const body: IDocumentBody = {
      dataStream: '\x1A\x1B\x1C甲\r\x1D\x1C乙\r\x1D\x0E\x0F丙\r',
      paragraphs: [{ startIndex: 4, paragraphId: 'para_a' }, { startIndex: 8, paragraphId: 'para_b' }, { startIndex: 13, paragraphId: 'para_c' }],
      tables: [{ startIndex: 0, endIndex: 11, tableId: 'table-1' }],
    }
    expect(plainTextBody(body)).toStrictEqual({ dataStream: '甲\r乙\r丙\r', paragraphs: [{ startIndex: 1, paragraphId: 'para_a' }, { startIndex: 3, paragraphId: 'para_b' }, { startIndex: 5, paragraphId: 'para_c' }] })
  })

  it('去掉分节、分栏、分页、区间与块的标记以及别的控制字符；制表符留下', () => {
    const body: IDocumentBody = {
      dataStream: 'a\tb\x1Fc\x1E\x10d\x11\ve\ff\x12\x13g\x14\x15\x00\r\n',
      paragraphs: [{ startIndex: 19, paragraphId: 'para_a' }],
      sectionBreaks: [{ startIndex: 20, sectionId: 'section-1' }],
    }
    expect(plainTextBody(body)).toStrictEqual({ dataStream: 'a\tbcdefg\r', paragraphs: [{ startIndex: 8, paragraphId: 'para_a' }] })
  })

  it('位置按 UTF-16 计（与 SDK 相同）：四字节的字符算两个', () => {
    expect(plainTextBody({ dataStream: '中😀\r', paragraphs: [{ startIndex: 3, paragraphId: 'para_a' }] })).toStrictEqual({ dataStream: '中😀\r', paragraphs: [{ startIndex: 3, paragraphId: 'para_a' }] })
    // 原来的位置同样按 UTF-16 认：前面有四字节的字符时，段落项仍对得上
    expect(plainTextBody({ dataStream: '😀\b\r', paragraphs: [{ startIndex: 3, paragraphId: 'para_a' }] })).toStrictEqual({ dataStream: '😀\r', paragraphs: [{ startIndex: 2, paragraphId: 'para_a' }] })
  })

  it('不以段落结尾的片段照原样留下（插进光标所在的段落），没有段落', () => {
    expect(plainTextBody({ dataStream: '一句话', textRuns: [{ st: 0, ed: 3, ts: { it: 1 } }] })).toStrictEqual({ dataStream: '一句话', paragraphs: [] })
  })

  it('不改传入的正文', () => {
    const body: IDocumentBody = { dataStream: 'x\by\r', paragraphs: [{ startIndex: 3, paragraphId: 'para_a' }], customBlocks: [{ startIndex: 1, blockId: 'image-1' }] }
    const before = structuredClone(body)
    plainTextBody(body)
    expect(body).toStrictEqual(before)
  })
})

/** 假的剪贴板服务：记下挂上的钩子；univer 只交出它 */
function fakeClipboard() {
  const hooks: IDocClipboardHook[] = []
  const service = {
    addClipboardHook: vi.fn((hook: IDocClipboardHook) => {
      hooks.push(hook)
      return {
        dispose: () => {
          const index = hooks.indexOf(hook)
          if (index !== -1)
            hooks.splice(index, 1)
        },
      }
    }),
  }
  const univer = {
    __getInjector: () => ({
      get: (id: unknown) => {
        if (id === IDocClipboardService)
          return service
        throw new Error('粘贴的处理只取剪贴板服务')
      },
    }),
  } as unknown as Univer
  return { univer, hooks, service }
}

function onlyHook(hooks: readonly IDocClipboardHook[]): Required<Pick<IDocClipboardHook, 'onBeforePaste' | 'onBeforePasteImage'>> {
  expect(hooks).toHaveLength(1)
  const [hook] = hooks
  if (hook?.onBeforePaste === undefined || hook.onBeforePasteImage === undefined)
    throw new Error('钩子应当同时处理粘贴的正文与图片文件')
  return { onBeforePaste: hook.onBeforePaste, onBeforePasteImage: hook.onBeforePasteImage }
}

describe('挂在剪贴板服务上的钩子', () => {
  it('粘贴之前把正文换成纯文本，上下文里的图片一并去掉（不会去读第三方地址，A19）', () => {
    const clipboard = fakeClipboard()
    installDocPastePolicy(clipboard.univer)
    const { onBeforePaste } = onlyHook(clipboard.hooks)
    const body: IDocumentBody = { dataStream: '图\b\r', paragraphs: [{ startIndex: 2, paragraphId: 'para_a' }], customBlocks: [{ startIndex: 1, blockId: 'image-1' }] }
    const context: IDocClipboardPasteContext = {
      targetUnitId: 'doc-1',
      documentData: {
        body,
        drawings: { 'image-1': { drawingId: 'image-1' } } as unknown as NonNullable<IDocClipboardPasteContext['documentData']['drawings']>,
        drawingsOrder: ['image-1'],
      },
    }
    expect(onBeforePaste(body, context)).toStrictEqual({ dataStream: '图\r', paragraphs: [{ startIndex: 1, paragraphId: 'para_a' }] })
    expect(context.documentData).not.toHaveProperty('drawings')
    expect(context.documentData).not.toHaveProperty('drawingsOrder')
  })

  it('粘贴的图片文件一律不收（交回 null，SDK 就不插入它）', async () => {
    const clipboard = fakeClipboard()
    installDocPastePolicy(clipboard.univer)
    const { onBeforePasteImage } = onlyHook(clipboard.hooks)
    await expect(onBeforePasteImage(new File(['x'], 'a.png', { type: 'image/png' }))).resolves.toBeNull()
  })

  it('销毁时摘掉钩子', () => {
    const clipboard = fakeClipboard()
    const policy = installDocPastePolicy(clipboard.univer)
    expect(clipboard.hooks).toHaveLength(1)
    policy.dispose()
    expect(clipboard.hooks).toEqual([])
  })
})
