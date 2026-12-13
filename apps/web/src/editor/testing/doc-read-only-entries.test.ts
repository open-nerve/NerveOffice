// 文字文档只读入口的共用清单（doc-read-only-entries.ts，M6-P2 S5 spec §8）：只读的说法与语言包一致；能编辑时不改动的恰好是过渡期守卫的两项；
// 每个 Facade 入口的调用只用参数（E2E 把它序列化到页面里执行），序列化之后照样调得到它要调的 Facade
import { describe, expect, it } from 'vitest'
import { DOC_TRANSITIONAL_COMMANDS } from '../profile/doc-entry-guards.ts'
import { DOC_READ_ONLY_MESSAGE } from '../profile/doc-locale.ts'
import { DOC_FACADE_ENTRIES, DOC_PROTECTION_WORDING, DOC_READ_ONLY_TEXT, DOC_UI_OUTCOMES, DOC_UI_SPOTS } from './doc-read-only-entries.ts'

/** 一次调用：方法的路径与参数 */
interface Call {
  readonly path: string
  readonly args: readonly unknown[]
}

/**
 * 记录调用的假 Facade（同表格的 read-only-entries.test.ts）：读任何属性都得到一个函数，调用它记下路径与参数、返回下一层的假对象；
 * then 读出 undefined（不是 thenable，可以 await）。入口里拿下标做比较与加减（indexOf、length），假对象换算成数时是 0
 */
function recorder(calls: Call[], path = ''): unknown {
  const target = function fake(): void {}
  return new Proxy(target, {
    get: (_target, key) => {
      if (key === 'then' || typeof key === 'symbol')
        return undefined
      if (key === 'valueOf')
        return () => 0
      return recorder(calls, path === '' ? key : `${path}.${key}`)
    },
    apply: (_target, _this, args: unknown[]) => {
      calls.push({ path, args })
      return recorder(calls, `${path}()`)
    },
  })
}

/** 把调用序列化再求值（与 E2E 的 runDocFacade 相同的做法：函数的源码在另一个作用域里重新求值），在假 Facade 上执行 */
async function runSerialized(call: (scope: never) => unknown): Promise<Call[]> {
  const calls: Call[] = []
  const scope = { api: recorder(calls, 'api'), document: recorder(calls, 'document') }
  // eslint-disable-next-line no-new-func, ts/no-implied-eval -- 就是要核对序列化之后的源码在别的作用域里照样能执行（不引用外面的变量）
  const revive = new Function(`return (${call.toString()})`) as () => (scope: unknown) => unknown
  await revive()(scope)
  return calls
}

describe('文字文档只读入口的共用清单：说法', () => {
  it('只读的说法与文字文档的语言包相同（doc-locale.ts 的 DOC_READ_ONLY_MESSAGE），不提“保护”', () => {
    expect(DOC_READ_ONLY_TEXT).toBe(DOC_READ_ONLY_MESSAGE)
    expect(DOC_READ_ONLY_TEXT).not.toMatch(DOC_PROTECTION_WORDING)
    expect('该内容已受保护，无法执行此操作。').toMatch(DOC_PROTECTION_WORDING)
  })
})

describe('文字文档只读入口的共用清单：入口与预期', () => {
  it('M0 的 8 个入口：界面 4 个（键入、删除、粘贴、加粗），Facade 4 个（标题、列表、表格、图片），名称与 id 不重复', () => {
    expect(Object.keys(DOC_UI_OUTCOMES)).toEqual(['typing', 'delete', 'paste', 'bold'])
    expect(DOC_FACADE_ENTRIES.map(entry => entry.name.split('：')[0])).toEqual(['标题', '列表', '表格', '图片'])
    expect(DOC_FACADE_ENTRIES.map(entry => entry.id)).toEqual(['heading', 'list', 'table', 'image'])
    expect(new Set(DOC_FACADE_ENTRIES.map(entry => entry.name)).size).toBe(DOC_FACADE_ENTRIES.length)
  })

  it('界面入口各有落笔的地方，粘贴另有复制的来源；都是正文里的一段文字（与样本的一致性在 E2E 的单元测试里核对）', () => {
    expect(Object.keys(DOC_UI_SPOTS)).toEqual(['typing', 'delete', 'copy', 'paste', 'bold'])
    expect(Object.values(DOC_UI_SPOTS).every(text => text.length >= 2 && !/[\r\n]/.test(text))).toBe(true)
    expect(new Set(Object.values(DOC_UI_SPOTS)).size).toBe(5)
  })

  it('能编辑时不改动的恰好是图片：能编辑时被过渡期守卫取消，取消的是守卫清单里的命令；其余的（含 M6-P3 S4 开放的表格）能编辑时执行完', () => {
    const transitional = DOC_TRANSITIONAL_COMMANDS.map(command => command.id)
    for (const entry of DOC_FACADE_ENTRIES) {
      if (entry.unchangedWhenEditable === true) {
        expect('canceled' in entry.edit ? transitional : [], entry.name).toContain('canceled' in entry.edit ? entry.edit.canceled : '（不是取消）')
        expect(entry.read, entry.name).toEqual(entry.edit)
      }
      else {
        expect('executed' in entry.edit, entry.name).toBe(true)
      }
    }
    expect(DOC_FACADE_ENTRIES.filter(entry => entry.unchangedWhenEditable).map(entry => entry.name.split('：')[0])).toEqual(['图片'])
    for (const [name, outcome] of Object.entries(DOC_UI_OUTCOMES))
      expect('executed' in outcome.edit, name).toBe(true)
  })

  it('只读时每一项都拦下：被拒绝、被取消，或者不发出命令，没有一项是“执行完”', () => {
    const reads = [...DOC_FACADE_ENTRIES.map(entry => entry.read), ...Object.values(DOC_UI_OUTCOMES).map(outcome => outcome.read)]
    expect(reads.filter(outcome => 'executed' in outcome)).toEqual([])
  })

  it.each(DOC_FACADE_ENTRIES.map(entry => [entry.name, entry] as const))('%s：序列化之后在别的作用域里照样调到 Facade（只用参数，不引用外面的变量）', async (_name, entry) => {
    const calls = await runSerialized(entry.call)
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.every(call => /^(?:api|document)\b/.test(call.path))).toBe(true)
  })

  it('各入口调的是预期的 Facade：标题改“居中段落”的样式，列表与表格执行守卫清单里的命令，图片宽高都给出、地址同源', async () => {
    const [heading, list, table, image] = await Promise.all(DOC_FACADE_ENTRIES.map(async entry => runSerialized(entry.call)))
    expect(heading?.map(call => call.path)).toEqual(['document.findParagraphByText', 'document.findParagraphByText().setStyle'])
    expect(heading?.[0]?.args).toEqual(['居中段落'])
    expect(heading?.[1]?.args).toEqual([{ namedStyleType: 5 }])
    expect(list?.find(call => call.path === 'api.executeCommand')?.args).toEqual(['doc.command.bullet-list'])
    expect(table?.find(call => call.path === 'api.executeCommand')?.args[0]).toBe('doc.command.create-table')
    const options = image?.find(call => call.path === 'document.insertImage')?.args[0] as { source: string, width: number, height: number }
    expect(options.source).toMatch(/^\/[^/]/)
    expect([typeof options.width, typeof options.height]).toEqual(['number', 'number'])
  })
})
