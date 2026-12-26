import type { CapturedImageTarget, createImageInputBridge } from '../internal-api/ui.ts'
import type { SystemImageInputData } from './image-input-data.ts'
import type { ImageInputProgress } from './image-input-runner.ts'
import type { ImageInputState } from './image-input-state.ts'
import type { ImageInputTask } from './image-input-task.ts'
import type { PlatformImageIo } from './platform-image-io.ts'
import { carriesFiles } from '../../shared/lib/dragged-files.ts'
import { writeSystemImage } from './image-clipboard.ts'
import { clipboardEventInput, readClipboardInput } from './image-input-data.ts'
import { classifyImageInput } from './image-input-policy.ts'
import { createImageInputRunner } from './image-input-runner.ts'
import { InputRejected } from './image-input-state.ts'
import { pickFiles } from './pick-files.ts'

export interface SystemImageInputOptions {
  readonly container: HTMLElement
  readonly bridge: Pick<ReturnType<typeof createImageInputBridge>, 'capture' | 'canWriteImage' | 'insertImage' | 'removeImage' | 'pasteTable' | 'pasteTableEvent' | 'gridFocused' | 'installCommands'>
  readonly io: Pick<PlatformImageIo, 'upload' | 'read'>
  readonly changed: (state: ImageInputState) => void
  readonly failed: (error: unknown) => void
}

export function installSystemImageInput(options: SystemImageInputOptions) {
  const runner = createImageInputRunner({ changed: options.changed, failed: options.failed })
  const { perform } = runner
  let disposed = false

  async function inputData(target: CapturedImageTarget, data: SystemImageInputData, kind: 'float' | 'cell', task: ImageInputTask, progress: ImageInputProgress): Promise<void> {
    const decision = classifyImageInput(data)
    if (decision.kind === 'reject')
      throw new InputRejected(decision.reason)
    if (decision.kind === 'delegate') {
      task.check()
      task.finish()
      // 从这里交给 SDK 自己的表格粘贴生命周期，正常更新选区不能取消已经提交的本次操作。
      if (!await options.bridge.pasteTable(target, { html: data.html, text: data.text, formulaClipboardPayload: data.formulaClipboardPayload }))
        throw new InputRejected('permission')
      return
    }
    progress.total = decision.files.length
    if (kind === 'cell' && decision.files.length !== 1)
      throw new InputRejected('selection')
    if (!options.bridge.canWriteImage(target, kind))
      throw new InputRejected('permission')
    for (const file of decision.files) {
      const uploaded = await task.run(async () => options.io.upload(file, task.signal))
      task.check()
      if (!options.bridge.insertImage(target, { source: uploaded.url, width: uploaded.width, height: uploaded.height }, kind))
        throw new InputRejected('permission')
      progress.completed += 1
    }
  }

  async function pasteTableEvent(data: SystemImageInputData): Promise<void> {
    if (disposed)
      return
    if (runner.busy()) {
      runner.reject('paste', 'busy')
      return
    }
    const latest = runner.begin()
    try {
      // 事件已经带齐正文，同步捕获并启动原 SDK；不读取预览，也不先用图片权限挡住只读提示。
      const result = await options.bridge.pasteTableEvent({ html: data.html, text: data.text, formulaClipboardPayload: data.formulaClipboardPayload })
      if (result && latest())
        options.changed({ kind: 'complete', operation: 'paste', completed: 0, total: 0 })
      // SDK 的权限拒绝已经显示原提示；false 不再叠加图片失败。
    }
    catch (error) {
      if (latest()) {
        options.changed({ kind: 'failed', operation: 'paste', reason: 'request', completed: 0, total: 0 })
        options.failed(error)
      }
    }
  }

  async function chooseFiles(kind: 'float' | 'cell'): Promise<boolean> {
    const target = options.bridge.capture('insert')
    return perform('insert', target, 0, async (task, progress) => {
      if (target === undefined || !options.bridge.canWriteImage(target, kind))
        throw new InputRejected('permission')
      const files = await task.run(async () => pickFiles(options.container, kind === 'float', task.signal))
      await inputData(target, { files }, kind, task, progress)
    })
  }

  const commands = options.bridge.installCommands({
    insert: async (kind, files) => files === undefined ? chooseFiles(kind) : insertFiles(files, kind),
    copy: async (target, image, cut) => perform(cut ? 'cut' : 'copy', target, 1, async (task, progress) => {
      await task.run(async () => writeSystemImage(image.source, task.signal, options.io.read))
      task.check()
      // 最终同步提交前解除监听；自己的删除通知不能把成功剪切误判成外部取消。
      task.finish()
      if (cut && !options.bridge.removeImage(target, image))
        throw new InputRejected('permission')
      progress.completed = 1
    }),
    paste: async target => perform('paste', target, 0, async (task, progress) => {
      const data = await task.run(async () => readClipboardInput(task.signal))
      await inputData(target, data, 'float', task, progress)
    }),
    rejected: (reason, intent, operation) => runner.reject(operation ?? (intent === 'insert' ? 'paste' : intent), reason),
  })

  async function insertFiles(files: readonly File[], kind: 'float' | 'cell' = 'float'): Promise<boolean> {
    const target = options.bridge.capture('insert')
    return perform('insert', target, files.length, async (task, progress) => {
      if (target === undefined)
        throw new InputRejected('permission')
      if (files.length === 0)
        throw new InputRejected('empty')
      await inputData(target, { files }, kind, task, progress)
    })
  }

  const inEditor = (event: Event): boolean => event.composedPath().includes(options.container)
  const stop = (event: Event): void => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const onPaste = (event: ClipboardEvent): void => {
    const data = event.clipboardData
    if (event.defaultPrevented || data === null || !inEditor(event) || !options.bridge.gridFocused())
      return
    const input = clipboardEventInput(data)
    const ordinaryTable = classifyImageInput(input).kind === 'delegate'
    // 普通表格保留原事件路径，包括 SDK 的可选公式剪贴板补充读取。
    if (input.files.length === 0 && ordinaryTable)
      return
    stop(event)
    if (ordinaryTable) {
      void pasteTableEvent(input)
      return
    }
    const target = options.bridge.capture('insert')
    void perform('paste', target, 0, async (task, progress) => {
      if (target === undefined)
        throw new InputRejected('permission')
      await inputData(target, input, 'float', task, progress)
    })
  }
  const onFileDrop = (event: DragEvent): void => {
    const data = event.dataTransfer
    if (event.defaultPrevented || data === null || !inEditor(event) || !carriesFiles(data))
      return
    // 格内文件导航始终同步取消；焦点、只读或格式拒绝都发生在此之后。
    stop(event)
    if (event.type === 'drop')
      void insertFiles(Array.from(data.files))
  }
  const document = options.container.ownerDocument
  document.addEventListener('paste', onPaste, true)
  document.addEventListener('dragover', onFileDrop, true)
  document.addEventListener('drop', onFileDrop, true)

  return {
    insertFiles,
    chooseFiles,
    cancel: runner.cancel,
    dispose: () => {
      if (disposed)
        return
      disposed = true
      runner.dispose()
      commands.dispose()
      document.removeEventListener('paste', onPaste, true)
      document.removeEventListener('dragover', onFileDrop, true)
      document.removeEventListener('drop', onFileDrop, true)
    },
  }
}
