// 文字文档只读入口的共用清单（M6-P2 S5 spec §8）：E2E（tests/e2e/specs/doc-editor/read-only.spec.ts）与测试构建的页面自检（S10）
// 用同一份入口与同一组预期，免得两份清单各自漂移（同表格的 read-only-entries.ts）。
// - M0 的 8 个入口（spikes/m0/e2e/v09-read-mode.spec.ts 的 DOC_ENTRIES）：界面 4 个（键入、删除、粘贴、加粗的快捷键）按法两边不同
//   （E2E 用 Playwright 真实的键盘，自检派发合成的事件），预期与落笔的地方在这里（DOC_UI_OUTCOMES、DOC_UI_SPOTS）；Facade 4 个（标题、列表、
//   表格、图片）的调用与预期都在这里（DOC_FACADE_ENTRIES）；
// - 三种情形：查看者与编辑者在阅读时都按 read 的预期，内容不变；编辑模式作对照，按 edit 的预期，键入、删除、粘贴、加粗、标题、列表确实改了，
//   图片被过渡期守卫取消、也不改（unchangedWhenEditable）；表格在 M6-P3 S4 开放，能编辑时执行完；
// - 只读的说法（DOC_READ_ONLY_TEXT）：与 editor/profile/doc-locale.ts 的 DOC_READ_ONLY_MESSAGE 相同，单元测试核对。
// 这个文件不引用任何模块：E2E 经模块边界的例外引用它（eslint.config.ts 的 SELFTEST_SHARED_FILES），Playwright 的进程里不能带进 Univer
// 与 web 的其他代码。编辑器的生产代码不引用它。
// Facade 入口的调用在 E2E 里被序列化到页面里执行（Function.prototype.toString，support/doc-probe.ts 的 runDocFacade），自检直接调用：
// 所以每个调用只能用它的参数，不能引用这个文件里的别的东西（常量也不行）。

/** 只读时被拦下的说法：SDK 的文档权限拒绝时弹出的提示（平台的语言包改成只读的说法），只读时入口守卫说的也是它 */
export const DOC_READ_ONLY_TEXT = '这份文档只能查看，不能修改。'

/** 提示里不该再出现的 SDK 原文（给受保护的内容写的） */
export const DOC_PROTECTION_WORDING = /保护/

/** 一步操作之后等到的信号 */
export type DocEntryOutcome
  /** 这条命令执行完 */
  = | { readonly executed: string }
  /** 被平台的守卫（入口守卫、过渡期守卫、只读守卫）取消：执行前的记录里 canceled 为真 */
    | { readonly canceled: string }
  /** 被 SDK 的文档权限拒绝（docs 的 DocPermissionController）：只有执行前的记录（没有取消），没有执行完的，弹出只读的提示 */
    | { readonly denied: string }
  /**
   * SDK 在发出这条命令之前就按权限拒绝（docs-ui 剪贴板服务的 _canEditTargets）：这条命令不出现，执行前的记录也没有，弹出只读的提示。
   * 没有命令可等：E2E 在它之后做一步有确定信号的操作，等到那个信号再核对（操作按先后处理）
   */
    | { readonly refused: string }

/** 两种打开方式下各自的预期 */
export interface DocEntryOutcomes {
  readonly read: DocEntryOutcome
  readonly edit: DocEntryOutcome
}

/**
 * 界面入口的预期（M0 的 U 类 4 项，spikes/m0/e2e/v09-read-mode.spec.ts 的 DOC_ENTRIES；按法两边不同，预期在这里）。
 * SDK 1.0.1 上实测（M6-P2 S5 第 3 批，Chromium 的探查）：
 * - 键入、删除：被 SDK 的文档权限拒绝（它认得出插入与删除文字的目标）。删除的外层命令 delete-left 照常执行完，被拒的是里面的 delete-text；
 * - 粘贴：docs-ui 的剪贴板服务在发出粘贴的命令之前按权限拒绝；
 * - 加粗：SDK 的文档权限认不出 set-inline-format 的目标、放过了它，走到改正文的 mutation，被只读守卫的防火墙取消（列表的入口同样如此）。
 *   防火墙是拦住格式类改动的唯一一层
 */
export const DOC_UI_OUTCOMES = {
  typing: { read: { denied: 'doc.command.insert-text' }, edit: { executed: 'doc.command.insert-text' } },
  delete: { read: { denied: 'doc.command.delete-text' }, edit: { executed: 'doc.command.delete-left' } },
  paste: { read: { refused: 'doc.command.inner-paste' }, edit: { executed: 'doc.command.inner-paste' } },
  bold: { read: { canceled: 'doc.mutation.rich-text-editing' }, edit: { executed: 'doc.command.set-inline-format-bold' } },
} as const satisfies Readonly<Record<string, DocEntryOutcomes>>

/**
 * 界面入口落笔的地方（样本 tests/e2e/support/doc-samples.ts 的正文段落里只出现一次、互不重叠，E2E 的单元测试核对）：能编辑时的对照在
 * 同一份文档里逐项做，前一项的改动不影响后一项的定位。E2E（support/doc-read-only.ts 的 DOC_UI_ENTRIES）与页面自检按同一份落笔
 */
export const DOC_UI_SPOTS = {
  /** 在它前面键入 */
  typing: '中英文混排',
  /** 光标放在它的第 3 个字后面按退格 */
  delete: 'English',
  /** 复制它的前两个字（页面自检不经剪贴板，粘贴的就是这两个字） */
  copy: '检查换行',
  /** 粘贴到它前面 */
  paste: '与标点',
  /** 选中它的前两个字加粗 */
  bold: '大号宋体',
} as const satisfies Readonly<Record<keyof typeof DOC_UI_OUTCOMES | 'copy', string>>

// ---- Facade 的声明：只写入口用到的部分（E2E 看不到 Univer 的类型，两边都按这份声明写；自检把真实的 Facade 当作它）----

/** 文字文档的一段（docs 的 FDocumentParagraph） */
export interface DocEntryParagraph {
  /** 改这一段的样式（执行 doc.command.update-paragraph-style） */
  readonly setStyle: (style: { readonly namedStyleType: number }) => boolean
}

/** 插入图片的选项（docs-drawing 的 Facade 的 insertImage，探针补上；宽与高都给出时不先读图片的尺寸，不发请求） */
export interface DocEntryImageOptions {
  readonly source: string
  /** core 的 ImageSourceType.URL */
  readonly imageSourceType: 'URL'
  readonly width: number
  readonly height: number
  readonly textRange: { readonly startOffset: number, readonly endOffset: number }
}

/** 这份文档（docs 与 docs-ui、docs-drawing 的 Facade 的 FDocument） */
export interface DocEntryDocument {
  readonly getBody: () => { readonly dataStream: string }
  /** 找不到时是 null */
  readonly findParagraphByText: (text: string) => DocEntryParagraph | null
  /** 设选区（docs-ui 的 Facade）；起止相同时是光标 */
  readonly setSelection: (startOffset: number, endOffset: number) => void
  /** 插入图片（docs-drawing 的 Facade，执行 doc.command.insert-doc-image） */
  readonly insertImage: (options: DocEntryImageOptions) => Promise<unknown>
}

export interface DocEntryApi {
  /** 直接执行一条命令（经命令服务，执行前的事件照常送出） */
  readonly executeCommand: (id: string, params?: object, options?: object) => Promise<boolean>
}

/** Facade 入口拿到的：Facade 与这份文档 */
export interface DocEntryScope {
  readonly api: DocEntryApi
  readonly document: DocEntryDocument
}

/** Facade 入口（M0 的 F 类 4 项） */
export interface DocFacadeEntry extends DocEntryOutcomes {
  /** 页面自检的检查项按它命名（facade.<id>） */
  readonly id: 'heading' | 'list' | 'table' | 'image'
  readonly name: string
  /** 只能用参数（见文件开头）。调用抛出的错误由调用方接住：被守卫取消的命令在调用方抛出取消的错误 */
  readonly call: (scope: DocEntryScope) => unknown
  /** 能编辑时也预期不改动：过渡期守卫取消（图片到 M6-P4 开放；表格在 M6-P3 S4 开放） */
  readonly unchangedWhenEditable?: true
}

/**
 * M0 的 Facade 入口（样本 tests/e2e/support/doc-samples.ts 上；spikes/m0/e2e/v09-read-mode.spec.ts 的 181–193 行）：
 * - 标题：“居中段落”设为二级标题（namedStyleType 5，core 的 NamedStyleType.HEADING_2）；
 * - 列表：光标放在“右对齐段落”的开头，加无序列表；
 * - 表格：光标放在文末的空段落，插入 2×2 的表格（M6-P3 S4 开放：能编辑时插入；阅读时命令照常执行，它的改动被只读防火墙取消，同列表）；
 * - 图片：在文末插入一张同源地址的图片（过渡期守卫取消，M6-P4 开放）。宽与高都给出，SDK 不先读图片的尺寸；万一没取消，地址也是同源的，
 *   不向第三方发请求（spec §8），这个地址上也没有图片
 */
export const DOC_FACADE_ENTRIES: readonly DocFacadeEntry[] = [
  {
    id: 'heading',
    name: '标题：“居中段落”设为二级标题',
    call: ({ document }) => {
      const paragraph = document.findParagraphByText('居中段落')
      if (paragraph === null)
        throw new Error('样本里没有“居中段落”')
      return paragraph.setStyle({ namedStyleType: 5 })
    },
    read: { denied: 'doc.command.update-paragraph-style' },
    edit: { executed: 'doc.command.update-paragraph-style' },
  },
  {
    id: 'list',
    name: '列表：“右对齐段落”加无序列表',
    call: async ({ api, document }) => {
      const start = document.getBody().dataStream.indexOf('右对齐段落')
      if (start < 0)
        throw new Error('样本里没有“右对齐段落”')
      document.setSelection(start, start)
      return api.executeCommand('doc.command.bullet-list')
    },
    read: { canceled: 'doc.mutation.rich-text-editing' },
    edit: { executed: 'doc.command.bullet-list' },
  },
  {
    id: 'table',
    name: '表格：文末插入 2×2 的表格',
    call: async ({ api, document }) => {
      const end = document.getBody().dataStream.length - 2
      document.setSelection(end, end)
      return api.executeCommand('doc.command.create-table', { rowCount: 2, colCount: 2 })
    },
    read: { canceled: 'doc.mutation.rich-text-editing' },
    edit: { executed: 'doc.command.create-table' },
  },
  {
    id: 'image',
    name: '图片：文末插入一张图片',
    call: async ({ document }) => {
      const end = document.getBody().dataStream.length - 2
      return document.insertImage({ source: '/nerve-e2e-doc-image-not-loaded.png', imageSourceType: 'URL', width: 120, height: 80, textRange: { startOffset: end, endOffset: end } })
    },
    read: { canceled: 'doc.command.insert-doc-image' },
    edit: { canceled: 'doc.command.insert-doc-image' },
    unchangedWhenEditable: true,
  },
]
