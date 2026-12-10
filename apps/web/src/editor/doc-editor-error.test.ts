import { describe, expect, it } from 'vitest'
import { DocEditorLoadError } from './doc-editor-error.ts'
import { SheetEditorLoadError } from './sheet-editor-error.ts'

describe('文字文档编辑器的加载失败', () => {
  it('带上原因、说明与起因；与表格的加载失败是两类，页面据此分别认出', () => {
    const cause = new Error('SDK 出错')
    const error = new DocEditorLoadError('create-failed', 'SDK 用快照创建文档时出错', { cause })
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(SheetEditorLoadError)
    expect(error.name).toBe('DocEditorLoadError')
    expect(error.reason).toBe('create-failed')
    expect(error.message).toBe('SDK 用快照创建文档时出错')
    expect(error.cause).toBe(cause)
  })
})
