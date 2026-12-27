// 回收站页（M2-P4 设计 §3.7，规则细则见 specs/P4-S3-回收站的规则.md，US-M2-09）：按空间列出删除单元、恢复、永久删除。
// 按需加载的页面，所以这里可以用弹窗（永久删除要确认）。接口用假的 fetch。
import type { SessionResponse, TrashEntry } from '@nerve-office/contracts'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { OUTCOME_REFRESH_TIME_LIMIT_MS } from '../shared/api/write-outcome.ts'
import { formatDateTime } from '../shared/lib/format.ts'
import { watchAnnouncement } from '../shared/testing/announcement.test-support.ts'
import { apiError, installFakeApi, inTurn, json, networkFailure } from '../shared/testing/fake-api.test-support.ts'
import { personIn } from '../shared/testing/people.test-support.ts'
import { personalSpaceOf, spaceRoutes } from '../shared/testing/spaces.test-support.ts'
import { deferred, settle } from './admin.test-support.ts'
import { renderApp } from './render-app.test-support.tsx'

const SESSION: SessionResponse = {
  user: { id: '0199a2c4-0000-7000-8000-00000000000a', username: 'amy', displayName: '艾米', systemRole: 'member' },
  personalSpace: { id: '0199a2c4-0000-7000-8000-0000000000a1', name: '艾米' },
  csrfToken: 'csrf-1',
  features: { localDraftsEnabled: true },
}

const SPACE_ID = SESSION.personalSpace.id
const ENTRY_ID = '0199a2c4-0000-7000-8000-0000000000e1'
const TRASH_KEY = `GET /api/trash?${new URLSearchParams({ spaceId: SPACE_ID }).toString()}`
const TRASH_PATH = `/spaces/${SPACE_ID}/trash`

function entry(changes: Partial<TrashEntry> = {}): TrashEntry {
  return {
    id: ENTRY_ID,
    spaceId: SPACE_ID,
    kind: 'folder',
    documentType: null,
    title: '方案',
    deletedBy: { id: SESSION.user.id, username: 'amy', displayName: '艾米' },
    deletedAt: '2026-09-29T02:00:00.000Z',
    expiresAt: '2026-10-29T02:00:00.000Z',
    origin: { parentId: null, parentName: null, available: true },
    documentCount: 3,
    permissions: { canRestore: true, canPurge: true },
    ...changes,
  }
}

function loggedIn(handlers: Parameters<typeof installFakeApi>[0] = {}) {
  return installFakeApi({
    'GET /api/auth/session': () => json(200, SESSION),
    ...spaceRoutes(SESSION),
    ...handlers,
  })
}

async function rowOf(title: string): Promise<HTMLElement> {
  const table = await screen.findByRole('table', { name: '回收站列表' })
  return within(table).getAllByRole('row').filter(row => row.textContent?.includes(title) === true)[0] as HTMLElement
}

describe('US-M2-09 回收站', () => {
  it('每一条给出种类、名称、谁在什么时候删的、原位置、到期时间与里面的文档份数', async () => {
    loggedIn({ [TRASH_KEY]: () => json(200, { items: [entry()], nextCursor: null }) })
    renderApp(TRASH_PATH)
    expect(await screen.findByRole('heading', { name: '我的空间 的回收站' })).toBeInTheDocument()
    expect(screen.getByText('删除的内容在回收站里保留 30 天，到期后自动永久删除。')).toBeInTheDocument()
    const row = await rowOf('方案')
    expect(within(row).getByText('文件夹')).toBeInTheDocument()
    expect(within(row).getByText('3 份文档')).toBeInTheDocument()
    // 删除者用 PersonName（显示名与登录名分开呈现），时间另起一行（M2-P6 复核 M2）
    expect(personIn(row, '艾米', 'amy')).toBeInTheDocument()
    expect(within(row).getByText(formatDateTime('2026-09-29T02:00:00.000Z'))).toBeInTheDocument()
    expect(within(row).getByText('空间的根目录')).toBeInTheDocument()
  })

  it('US-M6-14 单独删除的文档写它是哪一类：表格、文字文档，没见过的类型请人刷新页面，整页照常', async () => {
    const items = (['sheet', 'doc', 'unknown'] as const).map((documentType, index) =>
      entry({ id: `0199a2c4-0000-7000-8000-0000000000e${index + 1}`, title: `文档${index + 1}`, kind: 'document', documentType, documentCount: 1 }))
    loggedIn({ [TRASH_KEY]: () => json(200, { items, nextCursor: null }) })
    renderApp(TRASH_PATH)
    expect(within(await rowOf('文档1')).getByText('表格')).toBeInTheDocument()
    expect(within(await rowOf('文档2')).getByText('文字文档')).toBeInTheDocument()
    expect(within(await rowOf('文档3')).getByText('未知类型（请刷新页面）')).toBeInTheDocument()
  })

  it('删除者的显示名是从右到左的文字：在 <bdi> 里，不打乱同一格里的时间（M2-P6 复核 M2）', async () => {
    loggedIn({ [TRASH_KEY]: () => json(200, { items: [entry({ deletedBy: { id: SESSION.user.id, username: 'shalom', displayName: 'שלום' } })], nextCursor: null }) })
    renderApp(TRASH_PATH)
    const row = await rowOf('方案')
    const name = personIn(row, 'שלום', 'shalom')
    expect(name.querySelector('bdi')).toHaveTextContent('שלום')
    // 时间不与名字拼在同一段文字里：它在自己的元素里
    expect(within(row).getByText(formatDateTime('2026-09-29T02:00:00.000Z')).tagName).toBe('TIME')
  })

  it('整页只有一个"回收站"的标题（读屏按标题导航不会读到两遍）；说明与恢复的规则一致（审查建议 8、4）', async () => {
    loggedIn({ [TRASH_KEY]: () => json(200, { items: [entry()], nextCursor: null }) })
    renderApp(TRASH_PATH)
    // 等列表出来：过去列表里另有一个同名的 sr-only 标题，两个标题的文本一模一样
    expect(await screen.findByText('方案')).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { name: '我的空间 的回收站' })).toHaveLength(1)
    // 恢复还要求"编辑者及以上"：被降为查看者的删除者看不到"恢复"，说明不能只说"删除的人能恢复"
    expect(screen.getByText('能恢复的是空间管理员，以及删除它的人（要仍有编辑者及以上的角色）；永久删除只有空间管理员能做。')).toBeInTheDocument()
  })

  it('原位置已经不在：列表里说明；恢复之后明确告诉用户它回到了空间的根目录', async () => {
    let items = [entry({ origin: { parentId: '0199a2c4-0000-7000-8000-0000000000f9', parentName: null, available: false } })]
    loggedIn({
      [TRASH_KEY]: () => json(200, { items, nextCursor: null }),
      [`POST /api/trash/${ENTRY_ID}/restore`]: () => {
        items = []
        return json(200, { id: ENTRY_ID, kind: 'folder', title: '方案', spaceId: SPACE_ID, folderId: null, movedToRoot: true })
      },
    })
    renderApp(TRASH_PATH)
    expect(await screen.findByText('原位置已不存在')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '恢复 方案' }))
    expect(await screen.findByText('「方案」原来的位置已经不在了，已恢复到空间的根目录')).toBeInTheDocument()
    expect(screen.getByText('回收站里没有内容')).toBeInTheDocument()
  })

  it('恢复到原位置：说明只写恢复，不提根目录', async () => {
    let items = [entry({ origin: { parentId: '0199a2c4-0000-7000-8000-0000000000f8', parentName: '归档', available: true } })]
    loggedIn({
      [TRASH_KEY]: () => json(200, { items, nextCursor: null }),
      [`POST /api/trash/${ENTRY_ID}/restore`]: () => {
        items = []
        return json(200, { id: ENTRY_ID, kind: 'folder', title: '方案', spaceId: SPACE_ID, folderId: '0199a2c4-0000-7000-8000-0000000000f8', movedToRoot: false })
      },
    })
    renderApp(TRASH_PATH)
    expect(await screen.findByText('文件夹「归档」')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '恢复 方案' }))
    expect(await screen.findByText('已恢复「方案」')).toBeInTheDocument()
  })

  it('永久删除要先确认：弹窗说清楚后果，确认之后这一条就没了', async () => {
    let items = [entry()]
    const api = loggedIn({
      [TRASH_KEY]: () => json(200, { items, nextCursor: null }),
      [`DELETE /api/trash/${ENTRY_ID}`]: () => {
        items = []
        return new Response(null, { status: 204 })
      },
    })
    renderApp(TRASH_PATH)
    fireEvent.click(await screen.findByRole('button', { name: '永久删除 方案' }))
    const dialog = await screen.findByRole('dialog', { name: '永久删除「方案」？' })
    expect(within(dialog).getByText('永久删除之后内容就找不回来了，里面的文档与它们的历史一并清除。')).toBeInTheDocument()
    const purged = watchAnnouncement('已永久删除「方案」')
    fireEvent.click(within(dialog).getByRole('button', { name: '永久删除' }))
    expect(await screen.findByText('已永久删除「方案」')).toBeInTheDocument()
    expect(api.requests.some(request => request.key === `DELETE /api/trash/${ENTRY_ID}`)).toBe(true)
    // 说明条等弹窗关掉之后才出现（M2-P5 复验 S1）：出现的那一刻页面不在 aria-hidden 之下、焦点已经交还。打开弹窗的那一行已经不在：
    // 弹窗把焦点交给页面的标题，随后出现的说明条接住焦点，读屏读得到；焦点不落到 body
    expect(purged()).toEqual({ ariaHidden: false, focusReturned: true })
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText('已永久删除「方案」').closest('[role="status"]')))
  })

  it('别人已经动过它（404）：列表刷新，并说明这一条已经不在回收站里了', async () => {
    let items = [entry()]
    loggedIn({
      [TRASH_KEY]: () => json(200, { items, nextCursor: null }),
      [`POST /api/trash/${ENTRY_ID}/restore`]: () => {
        items = []
        return apiError(404, 'NOT_FOUND')
      },
    })
    renderApp(TRASH_PATH)
    fireEvent.click(await screen.findByRole('button', { name: '恢复 方案' }))
    expect(await screen.findByText('这一条已经不在回收站里了（可能已被别人恢复或永久删除），列表已刷新')).toBeInTheDocument()
  })

  it('权限一律读服务端给的：不能动的那一条没有恢复与永久删除', async () => {
    loggedIn({ [TRASH_KEY]: () => json(200, { items: [entry({ permissions: { canRestore: false, canPurge: false } })], nextCursor: null }) })
    renderApp(TRASH_PATH)
    expect(await screen.findByText('方案')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '恢复 方案' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '永久删除 方案' })).not.toBeInTheDocument()
  })

  it('按游标加载下一页；空间看不到了时与别处一样说明', async () => {
    loggedIn({
      [TRASH_KEY]: () => json(200, { items: [entry()], nextCursor: 'c1' }),
      [`GET /api/trash?${new URLSearchParams({ spaceId: SPACE_ID, cursor: 'c1' }).toString()}`]: () => json(200, { items: [entry({ id: '0199a2c4-0000-7000-8000-0000000000e2', title: '旧周报', kind: 'document', documentCount: 1 })], nextCursor: null }),
    })
    renderApp(TRASH_PATH)
    fireEvent.click(await screen.findByRole('button', { name: '加载更多' }))
    expect(await screen.findByText('旧周报')).toBeInTheDocument()
  })

  it('空间看不到了：与空间页同一句说明', async () => {
    loggedIn({ [`GET /api/spaces/${SPACE_ID}`]: () => apiError(404, 'NOT_FOUND') })
    renderApp(TRASH_PATH)
    await waitFor(() => expect(screen.getByText('空间不存在，或者你没有访问权限')).toBeInTheDocument())
    // 这样的页面同样有标题（M2-P6 复核 G5）
    expect(screen.getByRole('heading', { level: 1, name: '空间不存在' })).toBeInTheDocument()
  })

  it('回收站先得到 404、页头的请求晚回来：不等它，直接说空间不存在；页头拿着看不到之前的旧结果回来也不改口（第二批 S-2 的 T1）', async () => {
    const header = deferred()
    loggedIn({
      [`GET /api/spaces/${SPACE_ID}`]: header.handler,
      [TRASH_KEY]: () => apiError(404, 'NOT_FOUND'),
    })
    renderApp(TRASH_PATH)
    // 页头的请求还在路上
    expect(await screen.findByRole('heading', { level: 1, name: '空间不存在' })).toBeInTheDocument()
    expect(screen.getByText('空间不存在，或者你没有访问权限')).toBeInTheDocument()
    // 页头回来了（看不到之前就发出的请求，结果还是看得到）：仍是空间不存在，不显示回收站的标题与"加载失败"
    header.resolve(json(200, personalSpaceOf(SESSION)))
    await settle()
    expect(screen.getByRole('heading', { level: 1, name: '空间不存在' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '我的空间 的回收站' })).toBeNull()
    expect(screen.queryByText('回收站加载失败')).toBeNull()
  })
})

describe('US-M2-09 回收站：没能完成时（M2-P6 复核 S1–S5）', () => {
  it('恢复得到 404，而整个空间已经看不到了：页面换成"空间不存在"，不留着旧的行，也不说"列表已刷新"（P4）', async () => {
    let gone = false
    loggedIn({
      [`GET /api/spaces/${SPACE_ID}`]: () => (gone ? apiError(404, 'NOT_FOUND') : json(200, personalSpaceOf(SESSION))),
      [TRASH_KEY]: () => (gone ? apiError(404, 'NOT_FOUND') : json(200, { items: [entry()], nextCursor: null })),
      [`POST /api/trash/${ENTRY_ID}/restore`]: () => {
        gone = true
        return apiError(404, 'NOT_FOUND')
      },
    })
    renderApp(TRASH_PATH)
    fireEvent.click(await screen.findByRole('button', { name: '恢复 方案' }))
    expect(await screen.findByText('空间不存在，或者你没有访问权限')).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: '回收站列表' })).toBeNull()
    expect(screen.queryByRole('button', { name: '恢复 方案' })).toBeNull()
    expect(screen.queryByText(/列表已刷新/)).toBeNull()
  })

  it('恢复得到 403（空间刚被归档）：回收站与页头按新的权限重新请求，"恢复"随之消失；服务端说的原因写在说明里，说明接住焦点（P5）', async () => {
    let archived = false
    const api = loggedIn({
      [TRASH_KEY]: () => json(200, { items: [entry({ permissions: archived ? { canRestore: false, canPurge: false } : { canRestore: true, canPurge: true } })], nextCursor: null }),
      [`POST /api/trash/${ENTRY_ID}/restore`]: () => {
        archived = true
        return apiError(403, 'PERMISSION_DENIED', '空间已归档，只能查看')
      },
    })
    renderApp(TRASH_PATH)
    const restore = await screen.findByRole('button', { name: '恢复 方案' })
    restore.focus()
    const listed = api.requests.filter(request => request.key === TRASH_KEY).length
    fireEvent.click(restore)
    const text = '没能恢复「方案」：空间已归档，只能查看'
    expect(await screen.findByText(text)).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('button', { name: '恢复 方案' })).toBeNull())
    expect(api.requests.filter(request => request.key === TRASH_KEY).length).toBeGreaterThan(listed)
    expect(api.requests.filter(request => request.key === `GET /api/spaces/${SPACE_ID}`).length).toBeGreaterThan(1)
    expect(screen.queryByText('你没有执行这个操作的权限')).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText(text).closest('[tabindex="-1"]')))
  })

  it('永久删除得到 404（别人已经动过它）：目的已经达到，弹窗关掉，列表刷新之后说明它已经不在回收站里了', async () => {
    let items = [entry()]
    loggedIn({
      [TRASH_KEY]: () => json(200, { items, nextCursor: null }),
      [`DELETE /api/trash/${ENTRY_ID}`]: () => {
        items = []
        return apiError(404, 'NOT_FOUND')
      },
    })
    renderApp(TRASH_PATH)
    fireEvent.click(await screen.findByRole('button', { name: '永久删除 方案' }))
    const dialog = await screen.findByRole('dialog', { name: '永久删除「方案」？' })
    const gone = watchAnnouncement('这一条已经不在回收站里了')
    fireEvent.click(within(dialog).getByRole('button', { name: '永久删除' }))
    expect(await screen.findByText('这一条已经不在回收站里了（可能已被别人恢复或永久删除），列表已刷新')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // 同样等弹窗关掉、焦点交还之后才出现（M2-P5 复验 S1），随即接住焦点。说明条在自己的 effect 里接焦点：与关掉同一次渲染出现时，
    // 那一刻焦点已经在它身上，看不出早晚；弹窗随后交还焦点（那一行已经不在，交给标题），焦点最后停在标题上——所以看最后的焦点
    expect(gone()).toEqual({ ariaHidden: false, focusReturned: true })
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText('这一条已经不在回收站里了（可能已被别人恢复或永久删除），列表已刷新').closest('[role="status"]')))
    expect(screen.getByText('回收站里没有内容')).toBeInTheDocument()
  })

  it('永久删除得到 404、随后刷新回收站失败（仍然断网）：说明列表没能刷新，不说"列表已刷新"——那一行还在（第五批 G3）', async () => {
    let lists = 0
    loggedIn({
      [TRASH_KEY]: () => {
        lists += 1
        return lists === 1 ? json(200, { items: [entry()], nextCursor: null }) : networkFailure()
      },
      [`DELETE /api/trash/${ENTRY_ID}`]: () => apiError(404, 'NOT_FOUND'),
    })
    renderApp(TRASH_PATH)
    fireEvent.click(await screen.findByRole('button', { name: '永久删除 方案' }))
    const dialog = await screen.findByRole('dialog', { name: '永久删除「方案」？' })
    fireEvent.click(within(dialog).getByRole('button', { name: '永久删除' }))
    expect(await screen.findByText('这一条已经不在回收站里了（可能已被别人恢复或永久删除），列表没能刷新，显示的可能还是之前的，请稍后再看', {}, { timeout: 4000 })).toBeInTheDocument()
    expect(lists).toBeGreaterThan(1)
    expect(screen.queryByText(/列表已刷新/)).toBeNull()
    expect(screen.getByRole('button', { name: '永久删除 方案' })).toBeInTheDocument()
  })

  it('恢复得到 404、随后刷新回收站失败：同样说明列表没能刷新（第五批 G3：原来什么也不说）', async () => {
    let lists = 0
    loggedIn({
      [TRASH_KEY]: () => {
        lists += 1
        return lists === 1 ? json(200, { items: [entry()], nextCursor: null }) : networkFailure()
      },
      [`POST /api/trash/${ENTRY_ID}/restore`]: () => apiError(404, 'NOT_FOUND'),
    })
    renderApp(TRASH_PATH)
    fireEvent.click(await screen.findByRole('button', { name: '恢复 方案' }))
    expect(await screen.findByText('这一条已经不在回收站里了（可能已被别人恢复或永久删除），列表没能刷新，显示的可能还是之前的，请稍后再看', {}, { timeout: 4000 })).toBeInTheDocument()
    expect(screen.queryByText(/列表已刷新/)).toBeNull()
  })

  it('恢复的结果未知：列表刷新，说明它可能已经恢复了（S1）', async () => {
    let items = [entry()]
    loggedIn({
      [TRASH_KEY]: () => json(200, { items, nextCursor: null }),
      [`POST /api/trash/${ENTRY_ID}/restore`]: () => {
        items = []
        return networkFailure()
      },
    })
    renderApp(TRASH_PATH)
    fireEvent.click(await screen.findByRole('button', { name: '恢复 方案' }))
    expect(await screen.findByText('没能确认「方案」是否已经恢复（网络连接失败，请检查网络后重试）。列表已刷新：它已经不在回收站里，就是恢复好了。')).toBeInTheDocument()
    expect(await screen.findByText('回收站里没有内容')).toBeInTheDocument()
  })

  it('最后一页加载完"加载更多"随之消失：焦点移到第一条新行，不落到 body（P13）', async () => {
    loggedIn({
      [TRASH_KEY]: () => json(200, { items: [entry()], nextCursor: 'c1' }),
      [`GET /api/trash?${new URLSearchParams({ spaceId: SPACE_ID, cursor: 'c1' }).toString()}`]: () => json(200, { items: [entry({ id: '0199a2c4-0000-7000-8000-0000000000e2', title: '旧周报', kind: 'document', documentCount: 1 })], nextCursor: null }),
    })
    renderApp(TRASH_PATH)
    const more = await screen.findByRole('button', { name: '加载更多' })
    more.focus()
    fireEvent.click(more)
    expect(await screen.findByText('旧周报')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '加载更多' })).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText('旧周报').closest('tr')))
  })

  it('浏览器标签页的标题是这个回收站（WCAG 2.4.2，S4）', async () => {
    loggedIn({ [TRASH_KEY]: () => json(200, { items: [entry()], nextCursor: null }) })
    renderApp(TRASH_PATH)
    await screen.findByRole('heading', { name: '我的空间 的回收站' })
    await waitFor(() => expect(document.title).toBe('我的空间 的回收站 - NerveOffice'))
  })
})

// 写入已经确定成功之后的刷新（Codex 对抗评审 CX4、CX5）
describe('US-M2-09 回收站：写入成功之后的刷新（Codex 对抗评审 CX4、CX5）', () => {
  const STILL = '列表还在刷新，显示的可能还是之前的，刷新好了会自动更新'

  it('永久删除成功（204），随后刷新回收站的请求一直不回来：到了时限确认框照常关掉，那一行按确定的写入结果已经不在；说明在关掉之后出现、说列表还在刷新，接住焦点；刷新回来之后不再说', async () => {
    // 跟着真实的时间走，另外可以一下子拨过时限；在前面留出 2 秒的余量
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      let finish: (response: Response) => void = () => {}
      const api = loggedIn({
        [TRASH_KEY]: inTurn(() => json(200, { items: [entry(), entry({ id: '0199a2c4-0000-7000-8000-0000000000e2', title: '旧周报', kind: 'document', documentCount: 1 })], nextCursor: null }), async () => new Promise<Response>((resolve) => {
          finish = resolve
        })),
        [`DELETE /api/trash/${ENTRY_ID}`]: () => new Response(null, { status: 204 }),
      })
      renderApp(TRASH_PATH)
      fireEvent.click(await screen.findByRole('button', { name: '永久删除 方案' }))
      const dialog = await screen.findByRole('dialog', { name: '永久删除「方案」？' })
      const purged = watchAnnouncement('已永久删除「方案」')
      fireEvent.click(within(dialog).getByRole('button', { name: '永久删除' }))
      await waitFor(() => expect(api.requests.filter(request => request.key === TRASH_KEY)).toHaveLength(2))
      await act(async () => vi.advanceTimersByTimeAsync(OUTCOME_REFRESH_TIME_LIMIT_MS - 2_000))
      expect(within(dialog).getByRole('button', { name: '正在处理…' })).toHaveAttribute('aria-disabled', 'true')
      await act(async () => vi.advanceTimersByTimeAsync(2_000))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      const notice = (await screen.findByText(/^已永久删除「方案」/)).closest('[role="status"]') as HTMLElement
      expect(notice).toHaveTextContent(`已永久删除「方案」；${STILL}`)
      expect(purged()).toEqual({ ariaHidden: false, focusReturned: true })
      await waitFor(() => expect(document.activeElement).toBe(notice))
      expect(screen.queryByRole('button', { name: '永久删除 方案' })).toBeNull()
      expect(screen.getByRole('button', { name: '永久删除 旧周报' })).toBeInTheDocument()
      await act(async () => finish(json(200, { items: [entry({ id: '0199a2c4-0000-7000-8000-0000000000e2', title: '旧周报', kind: 'document', documentCount: 1 })], nextCursor: null })))
      await waitFor(() => expect(notice).toHaveTextContent(/^已永久删除「方案」$/))
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('恢复成功，随后刷新回收站回 500：列表上方说明没能刷新（原因）、给出重试，那一条按确定的写入结果已经去掉；重试成功之后说明消失，列表是新的', async () => {
    const api = loggedIn({
      [TRASH_KEY]: () => json(200, { items: [entry()], nextCursor: null }),
      [`POST /api/trash/${ENTRY_ID}/restore`]: () => json(200, { id: ENTRY_ID, kind: 'folder', title: '方案', spaceId: SPACE_ID, folderId: null, movedToRoot: false }),
    })
    renderApp(TRASH_PATH)
    const restore = await screen.findByRole('button', { name: '恢复 方案' })
    api.on(TRASH_KEY, () => apiError(500, 'INTERNAL_ERROR'))
    fireEvent.click(restore)
    expect(await screen.findByText('已恢复「方案」', {}, { timeout: 4000 })).toBeInTheDocument()
    const problem = await screen.findByText('回收站没能刷新，显示的还是之前的内容', {}, { timeout: 4000 })
    const alert = problem.closest('[role="alert"]') as HTMLElement
    expect(alert).toHaveTextContent('服务器出了点问题，请稍后重试')
    expect(screen.getByText('回收站里没有内容')).toBeInTheDocument()
    api.on(TRASH_KEY, () => json(200, { items: [entry({ id: '0199a2c4-0000-7000-8000-0000000000e3', title: '别人删的', kind: 'document', documentCount: 1 })], nextCursor: null }))
    fireEvent.click(within(alert).getByRole('button', { name: '重试' }))
    expect(await screen.findByText('别人删的')).toBeInTheDocument()
    expect(screen.queryByText('回收站没能刷新，显示的还是之前的内容')).toBeNull()
  })
})
