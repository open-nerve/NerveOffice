// 文字文档插入图片的流程（image-flow.ts，M6-P4 S4 spec §3）：选文件、逐张上传、等组字结束、按那一刻的位置插入。上传、文件框与写进文档是替身，
// 位置的换算与任务的调度都是真的
import type { ImageInputState } from '../images/image-input-state.ts'
import type { PlatformImageIo } from '../images/platform-image-io.ts'
import type { DocImageFlowOptions, UploadedDocImage } from './image-flow.ts'
import type { DocImagePlace, DocImageSpot } from './image-place.ts'
import { File as NodeFile } from 'node:buffer'
import { DOC_TABLE_TOKENS } from '@nerve-office/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, NetworkError } from '../../shared/api/api-errors.ts'
import { deferred } from '../async-tools.ts'
import { createDocImageFlow } from './image-flow.ts'

vi.hoisted(() => {
  // jsdom 没有 Path2D：界面包在模块求值时可能创建它。这里不渲染
  globalThis.Path2D ??= class {} as unknown as typeof Path2D
})

type Uploaded = Awaited<ReturnType<PlatformImageIo['upload']>>

const PLACE: DocImagePlace = { at: 1, replaced: 0, ownParagraph: false }
const { tableStart, rowStart, cellStart } = DOC_TABLE_TOKENS

function uploaded(name: string): Uploaded {
  return { assetId: name, url: `/api/assets/${name}`, width: 120, height: 80, bytes: 1, mimeType: 'image/png' }
}

function file(name: string, type = 'image/png', size = 1): File {
  return new File([new Uint8Array(size)], name, { type })
}

const cleanups: (() => void)[] = []

beforeEach(() => {
  vi.stubGlobal('File', NodeFile)
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0))
    cleanup()
  vi.unstubAllGlobals()
})

function setup(files: readonly File[] = [file('one.png')]) {
  let unavailable: 'offline' | 'permission' | undefined
  let text = '甲乙\r\n'
  let selections = [{ start: 1, end: 1 }]
  const permission = new Set<() => void>()
  const edits = new Set<(actions: unknown) => void>()
  const states: ImageInputState[] = []
  const failed = vi.fn()
  const pick = vi.fn<DocImageFlowOptions['pick']>(async () => files)
  const upload = vi.fn<DocImageFlowOptions['io']['upload']>(async chosen => uploaded(chosen.name))
  const idle = vi.fn<DocImageFlowOptions['idle']>(async () => {})
  /** 写进文档的替身：正文里多出图片的占位，要跟着的时候光标到它后面 */
  const insert = vi.fn((_image: UploadedDocImage, spot: DocImageSpot): boolean => {
    text = `${text.slice(0, spot.at)}\b${text.slice(spot.at + spot.replaced)}`
    if (spot.follow)
      selections = [{ start: spot.at + 1, end: spot.at + 1 }]
    return true
  })
  const flow = createDocImageFlow({
    io: { upload },
    pick,
    unavailable: () => unavailable,
    onPermissionChange: (listener) => {
      permission.add(listener)
      return () => {
        permission.delete(listener)
      }
    },
    tracking: {
      dataStream: () => text,
      selections: () => selections,
      onEdit: (listener) => {
        edits.add(listener)
        return () => {
          edits.delete(listener)
        }
      },
    },
    idle,
    insert,
    changed: state => states.push(state),
    failed,
  })
  cleanups.push(flow.dispose)
  return {
    flow,
    pick,
    upload,
    idle,
    insert,
    states,
    failed,
    listeners: () => permission.size + edits.size,
    text: () => text,
    setText: (next: string) => {
      text = next
    },
    block: (next: 'offline' | 'permission' | undefined) => {
      unavailable = next
      for (const listener of [...permission])
        listener()
    },
    /** 最后一条提示 */
    last: () => states.at(-1),
    done: async () => vi.waitFor(() => expect(states.at(-1)?.kind).not.toBe('busy')),
  }
}

describe('不能插的时候：不开文件框，说明原因', () => {
  it.each(['offline', 'permission'] as const)('%s', (reason) => {
    const h = setup()
    h.block(reason)
    expect(h.flow.choose(PLACE)).toBe(false)
    expect(h.states).toEqual([{ kind: 'failed', operation: 'insert', reason, completed: 0, total: 0 }])
    expect(h.pick).not.toHaveBeenCalled()
  })

  it.each(['in-table', 'no-place'] as const)('%s', (problem) => {
    const h = setup()
    expect(h.flow.choose(problem)).toBe(false)
    expect(h.last()).toMatchObject({ kind: 'failed', reason: problem })
    expect(h.pick).not.toHaveBeenCalled()
  })

  it('上一次还没做完：说明正在进行；上一次照常做完', async () => {
    const h = setup()
    const slow = deferred<Uploaded>()
    h.upload.mockReturnValueOnce(slow.promise)
    expect(h.flow.choose(PLACE)).toBe(true)
    await vi.waitFor(() => expect(h.upload).toHaveBeenCalled())
    expect(h.flow.choose(PLACE)).toBe(false)
    expect(h.last()).toMatchObject({ kind: 'failed', reason: 'busy' })
    expect(h.pick).toHaveBeenCalledOnce()
    slow.resolve(uploaded('one.png'))
    await vi.waitFor(() => expect(h.last()).toEqual({ kind: 'complete', operation: 'insert', completed: 1, total: 1 }))
  })
})

describe('选文件并插入', () => {
  it('同一次调用里打开文件框（浏览器只在用户动作里让开）；做完之后不再听正文与许可的变化', async () => {
    const h = setup()
    expect(h.flow.choose(PLACE)).toBe(true)
    expect(h.pick).toHaveBeenCalledOnce()
    expect(h.states).toEqual([{ kind: 'busy', operation: 'insert', completed: 0, total: 0 }])
    await h.done()
    expect(h.last()).toEqual({ kind: 'complete', operation: 'insert', completed: 1, total: 1 })
    expect(h.insert).toHaveBeenCalledExactlyOnceWith({ source: '/api/assets/one.png', width: 120, height: 80 }, { ...PLACE, follow: true })
    expect(h.listeners()).toBe(0)
  })

  it('文件框里点了取消：说明已取消，不上传', async () => {
    const h = setup()
    h.pick.mockRejectedValueOnce(new DOMException('文件选择已取消', 'AbortError'))
    h.flow.choose(PLACE)
    await h.done()
    expect(h.last()).toMatchObject({ kind: 'cancelled', completed: 0 })
    expect(h.upload).not.toHaveBeenCalled()
    expect(h.failed).not.toHaveBeenCalled()
  })

  it('有一张不合规（类型、大小、张数）：整批都不传', async () => {
    for (const [files, reason] of [
      [[file('one.png'), file('two.svg', 'image/svg+xml')], 'type'],
      [[file('one.png'), file('big.png', 'image/png', 5 * 1024 * 1024 + 1)], 'size'],
      [Array.from({ length: 11 }, (_, index) => file(`${index}.png`)), 'count'],
    ] as const) {
      const h = setup(files)
      h.flow.choose(PLACE)
      await h.done()
      expect(h.last(), reason).toMatchObject({ kind: 'failed', reason, completed: 0 })
      expect(h.upload).not.toHaveBeenCalled()
    }
  })

  it('几张：前一张插进去之后才传下一张，先后不变，后一张接在前一张后面，光标跟着走', async () => {
    const h = setup([file('a.png'), file('b.png'), file('c.png')])
    const steps: string[] = []
    h.upload.mockImplementation(async (chosen) => {
      steps.push(`上传 ${chosen.name}`)
      return uploaded(chosen.name)
    })
    const insert = h.insert.getMockImplementation()
    h.insert.mockImplementation((image, spot) => {
      steps.push(`插入 ${image.source}`)
      return insert?.(image, spot) ?? false
    })
    h.flow.choose(PLACE)
    await h.done()
    expect(steps).toEqual(['上传 a.png', '插入 /api/assets/a.png', '上传 b.png', '插入 /api/assets/b.png', '上传 c.png', '插入 /api/assets/c.png'])
    expect(h.insert.mock.calls.map(([, spot]) => spot)).toEqual([1, 2, 3].map(at => ({ at, replaced: 0, ownParagraph: false, follow: true })))
    expect(h.text()).toBe('甲\b\b\b乙\r\n')
    expect(h.last()).toEqual({ kind: 'complete', operation: 'insert', completed: 3, total: 3 })
  })

  it('中间一张失败：停下，前面的留着，说清插进了几张；原因交给页面', async () => {
    const h = setup([file('a.png'), file('b.png'), file('c.png')])
    const error = new ApiError(409, 'ASSET_QUOTA_EXCEEDED', 'controlled-private-marker', { details: { kind: 'count' } })
    h.upload.mockResolvedValueOnce(uploaded('a.png')).mockRejectedValueOnce(error)
    h.flow.choose(PLACE)
    await h.done()
    expect(h.last()).toEqual({ kind: 'failed', operation: 'insert', reason: 'quota', completed: 1, total: 3 })
    expect(h.upload).toHaveBeenCalledTimes(2)
    expect(h.text()).toBe('甲\b乙\r\n')
    expect(h.failed).toHaveBeenCalledExactlyOnceWith(error)
    expect(JSON.stringify(h.states)).not.toContain('controlled-private-marker')
  })

  it('上传时断了网：说离线，不说一般的失败；还连着时照一般的失败说', async () => {
    const h = setup()
    h.upload.mockImplementationOnce(async () => {
      h.block('offline')
      throw new NetworkError('断网')
    })
    h.flow.choose(PLACE)
    await h.done()
    expect(h.last()).toMatchObject({ kind: 'failed', reason: 'offline' })

    const connected = setup()
    connected.upload.mockRejectedValueOnce(new NetworkError('没有回应'))
    connected.flow.choose(PLACE)
    await connected.done()
    expect(connected.last()).toMatchObject({ kind: 'failed', reason: 'request' })
  })

  it('正在组字：等到结束才插', async () => {
    const h = setup()
    const composing = deferred<void>()
    h.idle.mockReturnValueOnce(composing.promise)
    h.flow.choose(PLACE)
    await vi.waitFor(() => expect(h.idle).toHaveBeenCalled())
    expect(h.insert).not.toHaveBeenCalled()
    composing.resolve()
    await h.done()
    expect(h.insert).toHaveBeenCalledOnce()
  })

  it('上传期间位置落进了表格：不插，说明表格里不能放图片', async () => {
    const h = setup()
    h.upload.mockImplementationOnce(async () => {
      h.setText(`${tableStart}${rowStart}${cellStart}格\r\n`)
      return uploaded('one.png')
    })
    h.flow.choose({ ...PLACE, at: 4 })
    await h.done()
    expect(h.last()).toMatchObject({ kind: 'failed', reason: 'in-table', completed: 0, total: 1 })
    expect(h.insert).not.toHaveBeenCalled()
  })

  it('没能写进文档：算失败，不算插进去了', async () => {
    const h = setup()
    h.insert.mockReturnValueOnce(false)
    h.flow.choose(PLACE)
    await h.done()
    expect(h.last()).toMatchObject({ kind: 'failed', completed: 0, total: 1 })
  })
})

describe('插入已经拿到的文件（粘贴、拖放，M6-P4 S5）', () => {
  it('不开文件框，其余与选文件相同；提示按操作的名字', async () => {
    const h = setup()
    expect(h.flow.insertFiles('paste', [file('one.png'), file('two.gif', 'image/gif')], () => PLACE)).toBe(true)
    await h.done()
    expect(h.pick).not.toHaveBeenCalled()
    expect(h.upload.mock.calls.map(([chosen]) => chosen.name)).toEqual(['one.png', 'two.gif'])
    expect(h.text()).toBe('甲\b\b乙\r\n')
    expect(h.last()).toEqual({ kind: 'complete', operation: 'paste', completed: 2, total: 2 })
  })

  it('离线、没有许可、上一次还没做完：先说明，不去取位置（拖放会挪光标）', async () => {
    const h = setup()
    const place = vi.fn(() => PLACE)
    for (const reason of ['offline', 'permission'] as const) {
      h.block(reason)
      expect(h.flow.insertFiles('insert', [file('one.png')], place)).toBe(false)
      expect(h.last()).toEqual({ kind: 'failed', operation: 'insert', reason, completed: 0, total: 0 })
    }
    h.block(undefined)
    const uploading = deferred<Uploaded>()
    h.upload.mockReturnValueOnce(uploading.promise)
    h.flow.choose(PLACE)
    expect(h.flow.insertFiles('paste', [file('two.png')], place)).toBe(false)
    expect(h.states).toContainEqual(expect.objectContaining({ kind: 'failed', operation: 'paste', reason: 'busy' }))
    expect(place).not.toHaveBeenCalled()
    uploading.resolve(uploaded('one.png'))
    await h.done()
  })

  it('位置不能插（表格里）：说明，不上传', () => {
    const h = setup()
    expect(h.flow.insertFiles('paste', [file('one.png')], () => 'in-table')).toBe(false)
    expect(h.last()).toEqual({ kind: 'failed', operation: 'paste', reason: 'in-table', completed: 0, total: 0 })
    expect(h.upload).not.toHaveBeenCalled()
  })

  it('文件不合规：说明原因，一张也不传', async () => {
    const h = setup()
    h.flow.insertFiles('paste', [file('one.png'), file('报告.pdf', 'application/pdf')], () => PLACE)
    await h.done()
    expect(h.last()).toMatchObject({ kind: 'failed', operation: 'paste', reason: 'type', completed: 0 })
    expect(h.upload).not.toHaveBeenCalled()
  })
})

describe('先逐张上传，再连同别的内容写进文档（粘贴夹带图片的网页内容，M6-P4 S6）', () => {
  const sourceOf = (image: UploadedDocImage | undefined): string | undefined => image?.source

  it('一张一张传完才写进文档，按先后交给它；提示随着更新', async () => {
    const h = setup()
    const commit = vi.fn(async () => true)
    await expect(h.flow.uploadThen([file('one.png'), file('two.png')], commit)).resolves.toBe(true)
    expect(h.upload.mock.calls.map(([chosen]) => chosen.name)).toEqual(['one.png', 'two.png'])
    expect(commit).toHaveBeenCalledExactlyOnceWith([{ source: '/api/assets/one.png', width: 120, height: 80 }, { source: '/api/assets/two.png', width: 120, height: 80 }])
    expect(h.states).toEqual([{ kind: 'busy', operation: 'paste', completed: 0, total: 2 }, { kind: 'complete', operation: 'paste', completed: 2, total: 2 }])
    expect(h.insert, '不经插入图片的那一步').not.toHaveBeenCalled()
  })

  it('有一张传不上：不停下，那一张是空的；原因交给页面', async () => {
    const h = setup()
    const broken = new NetworkError('断了')
    h.upload.mockRejectedValueOnce(broken)
    const commit = vi.fn(async (_uploaded: readonly (UploadedDocImage | undefined)[]) => true)
    await expect(h.flow.uploadThen([file('one.png'), file('two.png')], commit)).resolves.toBe(true)
    expect(commit.mock.calls[0]?.[0].map(sourceOf)).toEqual([undefined, '/api/assets/two.png'])
    expect(h.last()).toEqual({ kind: 'complete', operation: 'paste', completed: 1, total: 2 })
    expect(h.failed.mock.calls).toEqual([[broken]])
  })

  it('离线：一张也不传，文字照样写进文档', async () => {
    const h = setup()
    h.block('offline')
    const commit = vi.fn(async (_uploaded: readonly (UploadedDocImage | undefined)[]) => true)
    await expect(h.flow.uploadThen([file('one.png')], commit)).resolves.toBe(true)
    expect(h.upload).not.toHaveBeenCalled()
    expect(commit.mock.calls).toEqual([[[undefined]]])
  })

  it('没有写进文档：说明已取消', async () => {
    const h = setup()
    await expect(h.flow.uploadThen([file('one.png')], async () => false)).resolves.toBe(false)
    expect(h.last()).toEqual({ kind: 'cancelled', operation: 'paste', completed: 1, total: 1 })
  })

  it('上传途中取消、换人：不再写进文档', async () => {
    const h = setup()
    const commit = vi.fn(async () => true)
    for (const stop of [() => h.flow.cancel(), () => h.block('permission')]) {
      const uploading = deferred<Uploaded>()
      h.upload.mockReturnValueOnce(uploading.promise)
      const done = h.flow.uploadThen([file('one.png')], commit)
      stop()
      uploading.resolve(uploaded('one.png'))
      await expect(done).resolves.toBe(false)
      expect(h.last()).toMatchObject({ kind: 'cancelled' })
    }
    expect(commit).not.toHaveBeenCalled()
  })
})

describe('取消', () => {
  it.each([
    ['编辑模式开始切换', (h: ReturnType<typeof setup>) => h.flow.cancel()],
    ['换人、撤权、会话暂停', (h: ReturnType<typeof setup>) => h.block('permission')],
  ])('%s：上传当即取消，回应晚到也不插，已经插进去的保留', async (_label, stop) => {
    const h = setup([file('a.png'), file('b.png')])
    const late = deferred<Uploaded>()
    h.upload.mockResolvedValueOnce(uploaded('a.png')).mockReturnValueOnce(late.promise)
    h.flow.choose(PLACE)
    await vi.waitFor(() => expect(h.upload).toHaveBeenCalledTimes(2))
    stop(h)
    expect(h.upload.mock.calls[1]?.[1]?.aborted).toBe(true)
    late.resolve(uploaded('b.png'))
    await h.done()
    expect(h.last()).toEqual({ kind: 'cancelled', operation: 'insert', completed: 1, total: 2 })
    expect(h.text()).toBe('甲\b乙\r\n')
    expect(h.failed).not.toHaveBeenCalled()
    expect(h.listeners()).toBe(0)
  })

  it('编辑器销毁：取消，之后不再报进展', async () => {
    const h = setup()
    const late = deferred<Uploaded>()
    h.upload.mockReturnValueOnce(late.promise)
    h.flow.choose(PLACE)
    await vi.waitFor(() => expect(h.upload).toHaveBeenCalled())
    const before = h.states.length
    h.flow.dispose()
    late.resolve(uploaded('one.png'))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(h.insert).not.toHaveBeenCalled()
    expect(h.states).toHaveLength(before)
  })
})
