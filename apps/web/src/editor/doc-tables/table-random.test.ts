// 随机的合并与随机的一串行列命令（M6-P4 S11 spec §7）：每一步之后表格都对得上（合并的范围与盖住的格子一致、不重叠），字要么原样留着、要么随着
// 整格一起删掉，光标在看得见的格子里；全部撤销回到原来的样子。种子固定，失败时能照样重来
import type { LaidOutDoc } from '../testing/doc-layout.test-support.ts'
import { ICommandService } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { DocTableDeleteColumnsCommand, DocTableDeleteRowsCommand, DocTableDeleteTableCommand, DocTableInsertColumnCommand, DocTableInsertRowCommand, DocTableTabCommand } from '@univerjs/docs-ui'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { injectorOf, validateDocBodyStructure } from '../internal-api/common.ts'
import { canvasStandIn, openLaidOutDoc, UNIT } from '../testing/doc-layout.test-support.ts'
import { caretCell, caretInto, comparable, dice, drawTable, randomTable, tableDoc } from '../testing/doc-table.test-support.ts'
import { DOC_TABLE_COMMANDS, installDocTables } from './table-policy.ts'
import '@univerjs/docs/facade'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

const TABLES = 60
/** 一条用例排几张：分开排，慢的机器上一条也不久（2026-12-27 main 的 CI #130 合在一条里超过 5 秒） */
const PER_CASE = 10
const STEPS = 8

const opened: LaidOutDoc[] = []
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => canvasStandIn())
})
afterEach(() => {
  for (const doc of opened.splice(0))
    doc.dispose()
  vi.restoreAllMocks()
})

it.each(Array.from({ length: TABLES / PER_CASE }, (_, index) => index * PER_CASE + 1))(`${TABLES} 张随机的表格，从第 %i 张起 ${PER_CASE} 张，每张连着做 ${STEPS} 步`, async (first) => {
  const { insertRow, insertColumn, removeRows, removeColumns } = DOC_TABLE_COMMANDS
  const steps = [
    ['上方插入行', insertRow, { position: 0 }],
    ['下方插入行', insertRow, { position: 1 }],
    ['左方插入列', insertColumn, { position: 0 }],
    ['右方插入列', insertColumn, { position: 1 }],
    ['删除行', removeRows, undefined],
    ['删除列', removeColumns, undefined],
  ] as const
  for (let seed = first; seed < first + PER_CASE; seed += 1) {
    const roll = dice(seed)
    const table = randomTable(roll)
    const data = tableDoc(table)
    expect(drawTable(data), '前提：画得回来').toEqual(table)
    const doc = openLaidOutDoc(data)
    opened.push(doc)
    const commands = injectorOf(doc.univer).get(ICommandService)
    for (const command of [DocTableInsertRowCommand, DocTableInsertColumnCommand, DocTableDeleteRowsCommand, DocTableDeleteColumnsCommand, DocTableDeleteTableCommand, DocTableTabCommand])
      commands.registerCommand(command)
    installDocTables(doc.univer, FUniver.newAPI(doc.univer), { unitId: UNIT, snapshot: doc.snapshot, select: doc.select })
    const original = structuredClone(comparable(doc.snapshot()))
    const trail = [JSON.stringify(table)]
    let done = 0
    for (let step = 0; step < STEPS; step += 1) {
      const texts = drawTable(doc.snapshot()).flat().filter(text => text.startsWith('字'))
      const at = texts[roll(texts.length || 1)]
      if (at === undefined)
        break
      const [name, id, params] = steps[roll(steps.length)] ?? steps[0]
      const before = drawTable(doc.snapshot())
      caretInto(doc, at)
      // 界面上都是异步执行的：SDK 的这几条命令交回 Promise
      await commands.executeCommand(id, params)
      done += 1
      const after = drawTable(doc.snapshot())
      trail.push(`${name}（${at}）→ ${JSON.stringify(after)}`)
      const where = `种子 ${seed}：${trail.join('；')}`
      expect(validateDocBodyStructure(doc.snapshot().body ?? { dataStream: '' }), where).toEqual([])
      expect(after.flat().filter(text => text.includes('？')), where).toEqual([])
      const kept = after.flat().filter(text => text.startsWith('字')).toSorted()
      if (id === insertRow || id === insertColumn) {
        expect(kept, where).toEqual(before.flat().filter(text => text.startsWith('字')).toSorted())
      }
      else {
        // 光标所在的那一格一定删掉了，别的格子不会变样、不会多出来
        expect(kept, where).not.toContain(at)
        expect(before.flat(), where).toEqual(expect.arrayContaining(kept))
      }
      if (after.length > 0) {
        const [row, column] = caretCell(doc) ?? [-1, -1]
        expect(after[row]?.[column], where).toMatch(/^(?:字.*)?$/u)
      }
    }
    for (; done > 0; done -= 1)
      doc.undo()
    expect(comparable(doc.snapshot()), `种子 ${seed}：全部撤销`).toEqual(original)
  }
})
