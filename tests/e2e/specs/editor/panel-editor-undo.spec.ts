// DEF-099（M6-P3 S13；需求方 2026-12-13 决定在 P3 修）：表格面板里的编辑框按撤销、重做之后，键盘焦点要留在框里。
// SDK 1.0.1 的 executeEditorUndoRedoCommand（docs-ui）为了撤销编辑框自己的栈，先把聚焦的单元切到编辑框的文档、执行完再切回工作簿；切回时
// sheets-ui 把 DOM 焦点给了单元格编辑器的隐藏输入框，接着键入的字打开选中单元格的编辑器、写了进去。数据验证的应用范围框（RangeSelector）失去
// 焦点时另把文档整份重写一次，清空了重做栈（S12、S13 的诊断，P3 实施记录）。docs-ui 的补丁（UR-045）在切回之后，把这一步挪走的焦点还给编辑框。
// 两条用例各用一份新表格：在编辑框里分两次输入（各等它记进撤销栈），撤销一次、核对焦点仍在框里，重做一次，再撤销一次之后接着键入：字进编辑框，
// 单元格编辑器的文档仍是空的。框里的文字经公开的 Docs Facade 按单元 id 读；用到探针：标签 @test-build
import type { PanelBox } from '../../support/panel-editors.ts'
import { createUser } from '../../support/database.ts'
import { insertTextRecorded, undoOrRedo } from '../../support/editor-probe.ts'
import { expect, test } from '../../support/fixtures.ts'
import { pressUniverShortcut } from '../../support/keyboard.ts'
import { CONDITIONAL_FORMULA_BOX, DATA_VALIDATION_RANGE_BOX, focusedPanelBox, panelText } from '../../support/panel-editors.ts'
import { loginThroughApi } from '../../support/session.ts'
import { createSheetThroughApi, EDITOR_TEST_TIMEOUT, openAndEnterEditing } from '../../support/sheet.ts'

// 打开编辑器的用例：整份 spec 放宽时限（support/sheet.ts 里有实测数字与理由）
test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

/** 单元格编辑器的文档（core 的 DOCS_NORMAL_EDITOR_UNIT_ID_KEY）：没有打开单元格编辑时是空的，键入的字进了单元格编辑器就在这里 */
const CELL_EDITOR_UNIT = '__INTERNAL_EDITOR__DOCS_NORMAL'

/** 一条用例：编辑框，先后两次输入的文字，撤销之后接着键入的一个字，登录用的用户名 */
interface UndoCase {
  readonly box: PanelBox
  readonly first: string
  readonly second: string
  readonly typed: string
  readonly user: string
}

const CASES: readonly UndoCase[] = [
  { box: DATA_VALIDATION_RANGE_BOX, first: 'A1:A5', second: '9', typed: '0', user: 'panel-undo-range' },
  { box: CONDITIONAL_FORMULA_BOX, first: 'abcdef', second: '9', typed: 'x', user: 'panel-undo-formula' },
]

test.describe('DEF-099 面板里的编辑框：撤销、重做之后键盘焦点留在框里', { tag: '@test-build' }, () => {
  for (const c of CASES) {
    test(`${c.box.name}：输入“${c.first}”“${c.second}”，撤销之后焦点仍在框里、能重做；再撤销之后接着键入“${c.typed}”，字进框、不进单元格`, async ({ page }) => {
      await loginThroughApi(page, await createUser(c.user, '作者'))
      await openAndEnterEditing(page, await createSheetThroughApi(page), 'steady')
      await c.box.open(page)
      const { unitId } = await focusedPanelBox(page, c.box)
      const input = page.locator(c.box.input)
      const text = async (): Promise<string> => panelText(page, unitId)
      await pressUniverShortcut(page, 'A')
      await insertTextRecorded(page, { unitId, text: c.first, expected: c.first, read: text })
      await insertTextRecorded(page, { unitId, text: c.second, expected: c.first + c.second, read: text })

      await undoOrRedo(page, 'Z')
      await expect.poll(text, { message: '撤销一次之后' }).toBe(c.first)
      await expect(input, '撤销之后键盘焦点仍在框里').toBeFocused()

      await undoOrRedo(page, 'Y')
      await expect.poll(text, { message: '重做一次之后' }).toBe(c.first + c.second)
      await expect(input, '重做之后键盘焦点仍在框里').toBeFocused()

      await undoOrRedo(page, 'Z')
      await expect.poll(text, { message: '再撤销一次之后' }).toBe(c.first)
      await page.keyboard.type(c.typed)
      await expect.poll(text, { message: '接着键入的字进了框' }).toBe(c.first + c.typed)
      await expect(input, '键入之后键盘焦点仍在框里').toBeFocused()
      expect(await panelText(page, CELL_EDITOR_UNIT), '单元格编辑器的文档仍是空的（字没有进单元格）').toBe('')
    })
  }
})
