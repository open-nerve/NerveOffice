// 文字文档的 E2E 探针（M6-P2 S3 spec §4）：只在测试构建里（vite build --mode e2e），由 createDocEditor 在就绪之后动态引入并装上，
// 用法与表格的探针（e2e-probe.ts）相同。生产构建里那个分支与这个分块都被去掉（门禁 artifacts 按构建产物核对，S4 接上页面之后）。
// 挂在 window.__nerveDocProbe：与表格的 __nerveEditorProbe 同名而类型不同时，web 与 E2E 两份 tsconfig 都报 TS2717，表格的 spec 又直接读它
// （spec §6）。内容：Univer 实例、Facade 与这份文档（FDocument，E2E 经它执行公开的编辑）、内存里的快照（与编辑器的捕获相同）、
// 本地修改序号、打开自检的结果与装上之后的命令日志（./command-log.ts，与表格的探针共用）。
// 只引用文字文档与共用的部分，不连带表格的包
import type { Univer } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'
import type { FDocument } from '@univerjs/docs/facade'
import type { OpenCheck } from '../profile/open-check.ts'
import type { ProbeCommand } from './command-log.ts'
import { startCommandLog } from './command-log.ts'

export interface DocEditorProbe {
  readonly univer: Univer
  /** 编辑器的 Facade */
  readonly univerAPI: FUniver
  /** 这份文档：E2E 经它执行公开的编辑 */
  readonly document: FDocument
  /** 内存里的快照，与编辑器的捕获相同（JSON.stringify(save())） */
  readonly snapshot: () => string
  /** 编辑器的本地修改序号（变更计数，与保存读的是同一个） */
  readonly changeSeq: () => number
  /** 这个编辑器的打开自检的结果（与 DocEditor.openCheck 相同） */
  readonly openCheck: OpenCheck
  /** 装上探针之后的命令日志：序号大于 after 的各条（默认全部） */
  readonly commands: (after?: number) => readonly ProbeCommand[]
}

declare global {
  interface Window {
    /** 只在测试构建里有 */
    __nerveDocProbe?: DocEditorProbe
  }
}

export interface DocProbeTarget {
  readonly univer: Univer
  readonly univerAPI: FUniver
  readonly document: FDocument
  readonly changeSeq: () => number
  readonly openCheck: OpenCheck
}

/** 装上探针，返回移除它的函数（编辑器销毁时调用：退订命令事件；已经换成别的探针时不动 window 上的那个） */
export function installDocProbe({ univer, univerAPI, document, changeSeq, openCheck }: DocProbeTarget): () => void {
  const log = startCommandLog(univerAPI, changeSeq)
  const probe: DocEditorProbe = {
    univer,
    univerAPI,
    document,
    snapshot: () => JSON.stringify(document.save()),
    changeSeq,
    openCheck,
    commands: log.commands,
  }
  window.__nerveDocProbe = probe
  return () => {
    log.dispose()
    if (window.__nerveDocProbe === probe)
      delete window.__nerveDocProbe
  }
}
