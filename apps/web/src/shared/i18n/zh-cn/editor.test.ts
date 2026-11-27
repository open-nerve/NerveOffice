// 编辑器页按文档类型的说法（M6-P2 S4 spec §8）：骨架里原来写死表格的 7 条与资源名的说法改由装配经页头插槽给出。
// 表格的逐字同 M6 之前（这里写的是原来的文字，改了就报）；文字文档的名词是“文字文档”、不提单元格与公式；没有插槽时的中性一份名词是“文档”。
// 出现时还不知道类型的三条（载入中、格式不受支持、载入失败）改为中性的“文档”
import type { EditorTypeWording } from './editor.ts'
import { profileResourceNames } from '@nerve-office/contracts'
import { describe, expect, it } from 'vitest'
import { editorMessages } from './editor.ts'

/** 一份说法里的全部文字（带参数的各取两种），用于核对用词 */
function textsOf(wording: EditorTypeWording, resources: readonly string[]): string[] {
  return [
    wording.capacityExceeded,
    wording.tooLarge,
    wording.nearCapacity(80),
    wording.formulasPending(true),
    wording.formulasPending(false),
    wording.inputLeft,
    wording.reopenFailed(true),
    wording.reopenFailed(false),
    wording.finishCellEditing,
    ...resources.map(name => wording.damagedResource(name)),
  ]
}

describe('按文档类型的说法（M6-P2 S4 spec §8）', () => {
  it('表格的说法逐字同 M6 之前', () => {
    const sheet = editorMessages.typeWording.sheet
    expect(sheet.capacityExceeded).toBe('表格超过容量上限（5 MiB）')
    expect(sheet.tooLarge).toBe('表格超过容量上限（5 MiB），无法保存')
    expect(sheet.nearCapacity(83)).toBe('这份表格已用去容量上限（5 MiB）的 83%，再加内容可能就保存不了了')
    expect(sheet.formulasPending(true)).toBe('这份表格的公式结果可能还没更新（上次保存时公式还没算完），进入编辑之后会自动重算并保存')
    expect(sheet.formulasPending(false)).toBe('这份表格的公式结果可能还没更新（上次保存时公式还没算完）')
    expect(sheet.inputLeft).toBe('单元格里正在输入的那一处没能取出（编辑器没有提交它），本页的内容里没有它，另存为副本也不含它')
    expect(sheet.reopenFailed(true)).toBe('编辑器没能重新打开，表格暂时显示不出来；本页的修改已经取出，另存为副本照常可用')
    expect(sheet.reopenFailed(false)).toBe('编辑器没能重新打开，表格暂时显示不出来')
    expect(sheet.finishCellEditing).toBe('请先完成单元格的编辑')
    expect(Object.fromEntries(profileResourceNames('sheet@1').map(name => [name, sheet.damagedResource(name)]))).toEqual({
      SHEET_CONDITIONAL_FORMATTING_PLUGIN: '条件格式',
      SHEET_DATA_VALIDATION_PLUGIN: '数据验证',
      SHEET_DEFINED_NAME_PLUGIN: '定义名称',
      SHEET_DRAWING_PLUGIN: '图片',
      SHEET_FILTER_PLUGIN: '筛选',
      SHEET_NOTE_PLUGIN: '批注',
      SHEET_RANGE_PROTECTION_PLUGIN: '保护设置',
      SHEET_RANGE_THEME_MODEL_PLUGIN: '表格样式',
      SHEET_WORKSHEET_PROTECTION_PLUGIN: '保护设置',
      SHEET_WORKSHEET_PROTECTION_POINT_PLUGIN: '保护设置',
    })
    // 白名单之外的（档案不全时报的、别的类型的）是“其他数据”；原型链上的名字也不当成认得的
    expect(sheet.damagedResource('DOC_DRAWING_PLUGIN')).toBe('其他数据')
    expect(sheet.damagedResource('SHEET_UNKNOWN_PLUGIN')).toBe('其他数据')
    expect(sheet.damagedResource('toString')).toBe('其他数据')
  })

  it('文字文档：名词是“文字文档”，不提表格、单元格与公式；doc@1 的资源各有说法，认不出的是“其他数据”', () => {
    const doc = editorMessages.typeWording.doc
    expect(doc.capacityExceeded).toBe('文字文档超过容量上限（5 MiB）')
    expect(doc.tooLarge).toBe('文字文档超过容量上限（5 MiB），无法保存')
    expect(doc.nearCapacity(80)).toBe('这份文字文档已用去容量上限（5 MiB）的 80%，再加内容可能就保存不了了')
    expect(doc.reopenFailed(false)).toBe('编辑器没能重新打开，文字文档暂时显示不出来')
    expect(Object.fromEntries(profileResourceNames('doc@1').map(name => [name, doc.damagedResource(name)]))).toEqual({
      DOC_DRAWING_PLUGIN: '图片',
      DOC_HYPER_LINK_PLUGIN: '链接',
      DOC_NOTE_PLUGIN: '导入的脚注',
      DOC_OBJECT_PERMISSION_PLUGIN: '权限设置',
      DOC_WORD_STYLES_PLUGIN: '导入的样式',
    })
    expect(doc.damagedResource('SHEET_DRAWING_PLUGIN')).toBe('其他数据')
    for (const text of textsOf(doc, profileResourceNames('doc@1')))
      expect(text).not.toMatch(/表格|单元格|公式/)
  })

  it('没有插槽时的中性一份：名词是“文档”，不提表格、单元格与公式，资源名都是“其他数据”', () => {
    const neutral = editorMessages.neutralWording
    expect(neutral.tooLarge).toBe('文档超过容量上限（5 MiB），无法保存')
    for (const name of [...profileResourceNames('sheet@1'), ...profileResourceNames('doc@1')])
      expect(neutral.damagedResource(name)).toBe('其他数据')
    for (const text of textsOf(neutral, []))
      expect(text).not.toMatch(/表格|单元格|公式/)
  })

  it('出现时还不知道类型的三条是中性的“文档”', () => {
    expect(editorMessages.loading).toBe('正在打开文档…')
    expect(editorMessages.unsupported).toBe('这份文档的格式比当前页面新，请刷新页面；刷新后仍然打不开，请联系管理员')
    expect(editorMessages.loadFailed('网络连接失败')).toBe('文档加载失败：网络连接失败')
  })
})
