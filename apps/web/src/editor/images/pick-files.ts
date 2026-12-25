// 打开系统的文件框选图片（表格与文字文档共用，M6-P4 S4 从 system-image-input.ts 抽出）：要在用户动作的同一次调用里执行，浏览器才让开。
// 取消选择、任务取消都以 AbortError 结束，临时的输入框总是去掉
import { IMAGE_INPUT_ACCEPT } from './image-input-policy.ts'
import { runImageTask } from './image-task.ts'

export async function pickFiles(container: HTMLElement, multiple: boolean, signal: AbortSignal): Promise<readonly File[]> {
  const input = container.ownerDocument.createElement('input')
  input.type = 'file'
  input.accept = IMAGE_INPUT_ACCEPT
  input.multiple = multiple
  input.hidden = true
  container.append(input)
  let changed = (): void => {}
  let cancelled = (): void => {}
  try {
    return await runImageTask(signal, async () => new Promise<readonly File[]>((resolve, reject) => {
      changed = () => {
        const files = Array.from(input.files ?? [])
        if (files.length === 0)
          reject(new DOMException('文件选择已取消', 'AbortError'))
        else
          resolve(files)
      }
      cancelled = () => reject(new DOMException('文件选择已取消', 'AbortError'))
      input.addEventListener('change', changed)
      input.addEventListener('cancel', cancelled)
      input.click()
    }))
  }
  finally {
    input.removeEventListener('change', changed)
    input.removeEventListener('cancel', cancelled)
    input.remove()
  }
}
