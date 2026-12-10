// SDK 面板里按防抖写进模型的输入（M3-P4 设计 §3.4"面板的防抖"、§7 的风险表）：用户在这些面板里改动之后，SDK 过一段时间才执行写模型的
// 命令。原包关闭面板不提前执行；M5-P3-S4 已修复数据验证的关闭/卸载提交，批注仍沿原有等待。没有对外的"立即提交"：
// 适配层记下这些面板开着时的用户输入，捕获之前等 SDK 的防抖到点（panel-debounce-watch.ts）；到点之前这段输入算"还没写进模型的输入"，
// 页头与离开提示据此算未保存（Codex 评审 CX4）。每一项是面板的 DOM 标记与防抖的时长（SDK 里的字面量，没有导出）：
// - 批注浮层的文本框：ui 的 useDebounceFn 默认 300 ms（views/hooks/use-debounce.ts:19-30：组件卸载时不清计时器），
//   sheets-note-ui 的 views/Note.tsx:110-143 用它写 SheetUpdateNoteCommand；1.0.1 的 ui lib/es/index.js:6584-6592、
//   sheets-note-ui lib/es/index.js:648（文本框的标记 :691，即 NOTE_TEXTAREA_SELECTOR）；
// - 数据验证的详情面板：@univerjs/core 再导出的 lodash debounce 1000 ms（sheets-data-validation-ui 的
//   views/components/DataValidationDetail.tsx。原包共用尾调用而丢掉不同种更新；M5-P3-S4 的登记补丁改为按输入顺序积累字段增量，
//   关闭/卸载时同步提交，退役取消，仍保持连续同种输入 1000 ms 的合并。根元素的标记仍是 data-u-comp="data-validation-detail"。
// - SDK 的右侧侧栏（ui 的 Sidebar，Codex 合并前评审 CX2，2026-12-10 需求方选“侧栏展开就等”）：里面有两个面板按延迟写模型——
//   docs-ui 的段落设置把行距与行距规则攒 16 ms 才执行 DocParagraphSettingCommand（rxjs 的 bufferTime(16)，1.0.1 的 lib/es/index.js:23021；
//   缩进与段前段后立即执行），卸载时退订、攒着的丢掉；drawing-ui 的图片变换面板（DrawingTransform）的宽、高、横纵位置按 lodash 的 debounce
//   300 ms 才通知写模型（INPUT_DEBOUNCE_TIME，:3663、:3759-3832）：表格的图片侧栏（sheets-drawing-ui）用它，自 M5 有图片起同样漏等；
//   文字文档的图片侧栏也挂着它，但 docs-drawing-ui 传 hasTransform: false（:5186），面板藏着、输入不进去，文字文档里攒着再写的只有行距。
//   侧栏关上时只把 visible 置假（ui :27221），里面的面板不卸载、DOM 还在，面板的根元素又都没有标记：所以按侧栏展开（aria-expanded，
//   ui :6380）认出面板开着，时长取其中最长的 300 ms（两类编辑器共用这一张表）——文字文档多等不到 0.3 秒，侧栏里别的面板（条件格式等）的
//   输入同样多等至多 0.3 秒（数据验证的详情另有自己的 1 秒）。
// 别的面板没有这样写模型的防抖：M3-P4 S4 核对 refer/univer 的各个界面包——条件格式、筛选、排序、查找替换、超链接、数字格式、编辑栏与名称框的
// 防抖只管界面；M6-P2 的 CX2 核对文字文档档案的界面包（docs-ui、docs-drawing-ui、drawing-ui、docs-hyper-link-ui、find-replace、
// docs-find-replace、ui）——悬停、滚动、重画、查找的匹配与段落设置侧栏的换 key 重建（ParagraphSettingIndex 的 300 ms）只管界面；
// 多张图片一起拖动时 docs-drawing-ui 按 throttle 50 ms 写位置，拖完（changeEnd）当即写最后的位置，不靠计时器。
// SDK 升级时由 E2E 回归（面板里改动之后立即退出编辑，服务器上有这次的改动）
import { NOTE_TEXTAREA_SELECTOR } from './dom-markers.ts'

/** 一种按防抖写模型的面板 */
export interface PanelDebounce {
  /** 叫什么（日志与测试） */
  readonly panel: 'note' | 'data-validation' | 'sidebar'
  /** 面板开着时页面上有它（SDK 的 DOM 标记） */
  readonly selector: string
  /** SDK 的防抖时长（毫秒）：最后一次改动之后这么久执行写模型的命令 */
  readonly delayMs: number
}

/** 数据验证的详情面板的根元素（sheets-data-validation-ui 的 views/components/DataValidationDetail.tsx 的 data-u-comp） */
const DATA_VALIDATION_DETAIL_SELECTOR = '[data-u-comp="data-validation-detail"]'

/** 展开着的右侧侧栏（ui 的 views/components/sidebar/Sidebar.tsx：根元素 data-u-comp="sidebar"，aria-expanded 随 visible） */
const EXPANDED_SIDEBAR_SELECTOR = '[data-u-comp="sidebar"][aria-expanded="true"]'

/** 侧栏里按延迟写模型的面板与各自的时长（见文件头）：侧栏的内容没有标记，取最长的 */
const SIDEBAR_PANEL_DELAYS_MS = { paragraphSetting: 16, drawingTransform: 300 } as const

/**
 * 数据验证详情的提交失败（M5R-I-05，补丁 UR-033 的 M5-P7 增量）：防抖到点或确认、关闭时有设置被命令拒绝（不合法的条件），那一项留在待办里、
 * 字段上显示错误。补丁在详情的根元素上挂这个属性，直到提交成功或详情卸载；平台据此把它算作“还没写进模型的输入”（panel-debounce-watch.ts）
 */
export const PANEL_UNCOMMITTED_ATTRIBUTE = 'data-nerve-uncommitted'
/** 上面的属性挂上或撤下（含卸载）时，补丁在详情所在的 document 上派发这个事件（不带内容），平台据此重新核对 */
export const PANEL_UNCOMMITTED_EVENT = 'nerve-panel-uncommitted'

export const PANEL_DEBOUNCES: readonly PanelDebounce[] = Object.freeze([
  Object.freeze({ panel: 'note', selector: NOTE_TEXTAREA_SELECTOR, delayMs: 300 } as const),
  Object.freeze({ panel: 'data-validation', selector: DATA_VALIDATION_DETAIL_SELECTOR, delayMs: 1000 } as const),
  Object.freeze({ panel: 'sidebar', selector: EXPANDED_SIDEBAR_SELECTOR, delayMs: Math.max(...Object.values(SIDEBAR_PANEL_DELAYS_MS)) } as const),
])
