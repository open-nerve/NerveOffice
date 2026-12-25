// 图片操作的一行提示（两类编辑器共用，M6-P4 S4 从表格的特性挪来）：只接收结构化状态，来源、文件名与原始异常不进入用户提示。
// 状态的类型由编辑器适配层定（ImageInputState），会话层不引用它，这里按文案表的键写：适配层多出一种操作或原因、文案表里没有时，
// 两类文档的页头插槽（sheet-chrome.tsx、doc-chrome.tsx）报类型错误
import { editorMessages } from '../../shared/i18n/zh-cn/editor.ts'

interface ImageInputProgress {
  readonly operation: keyof typeof editorMessages.images.operations
  readonly completed: number
  readonly total: number
}

export type ImageInputNoticeState = ImageInputProgress & (
  | { readonly kind: 'busy' | 'complete' | 'cancelled' }
  | { readonly kind: 'failed', readonly reason: keyof typeof editorMessages.images.reasons }
)

export function imageInputNotice(state: ImageInputNoticeState): string {
  const messages = editorMessages.images
  const operation = messages.operations[state.operation]
  const progress = state.completed > 0 && (state.operation === 'insert' || state.operation === 'paste')
    ? messages.progress(state.completed, state.total)
    : ''
  if (state.kind === 'failed')
    return messages.incomplete(operation) + messages.reasons[state.reason] + progress
  return messages[state.kind](operation) + progress
}
