// 编辑器页的操作与核对（P4 设计 §3.10）。
// Univer 把表格画在画布上，单元格没有可访问的元素：选中单元格只能按位置点击画布，位置按模板的默认行高、列宽与表头的大小算；
// 内容按接口取回的快照核对（服务器上保存的才算数）。页头、按钮与提示照常按角色与名称定位。
import type { CreatableDocumentType, SaveContentResponse } from '@nerve-office/contracts'
import type { Locator, Page, Request, Route } from '@playwright/test'
import { gunzipSync } from 'node:zlib'
import { EDIT_LEASE_HEARTBEAT_SECONDS, revisionFromEtag, saveContentResponseSchema, SHEET_TEMPLATE } from '@nerve-office/contracts'
import { clickNeedingConnection } from './connection-click.ts'
import { editLeaseEndReason } from './database.ts'
import { e2eOrigin } from './environment.ts'
import { expect } from './fixtures.ts'
import { pressUniverShortcut } from './keyboard.ts'
import { shownName } from './people.ts'

/**
 * 要打开编辑器的用例，整份 spec 用这个时限（M2-P4 复验 G3）：
 * 在 spec 的开头写 test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })。
 *
 * Playwright 默认的 30 秒对这些用例不够用：一份用例要开一到两次编辑器（下载 SDK、起公式 Worker、画完表格），
 * 再键入、保存、逐项核对，而里面单独一步的时限就已经是 30 秒（下面的 waitForEditor）——用例的总时限反倒成了最紧的那一道。
 * 本机实测（2026-09-30 两次全跑；2026-10-01 editor/ 在 chromium、chrome、webkit 上又全跑两次，取每份 spec 最慢的那一个用例）：
 * editor/read-only 13.3 秒、editor/features 10.6 秒、editor/conflict 8.8 秒、editor/reopen 7.5 秒，
 * 其余（csp、documents/copy、template、save、create、session、access）都在 6.2 秒以内；
 * 满载的本机上 conflict 出现过一次"点保存 30 秒超时"（重跑通过）。CI 的机器比本机慢好几倍，30 秒的余量不到 4 倍。
 * 时限只用来发现卡住的用例，所以按本机最慢的那一份留二十倍上下的余量，取 4 分钟。不用重试掩盖：出现重试即记为不稳定，
 * CI 上让这次运行失败（规范 §8.4，playwright.config.ts 的 failOnFlakyTests）。
 * 只读的快捷键回归（editor/read-only-shortcuts）更长，另用 SHORTCUT_SWEEP_TIMEOUT。
 */
export const EDITOR_TEST_TIMEOUT = 240_000

/**
 * 只读的快捷键回归（editor/read-only-shortcuts.spec.ts）的时限：一条用例要按遍 SDK 注册的全部快捷键（1.0.1 在苹果的平台上 78 种组合，
 * 每种都要复位、按下、核对），比别的用例长得多。本机实测（2026-10-01，三种选区各一条）：单个工作进程时每条 16.7–19.2 秒，
 * 与 editor/ 的其他用例一起跑时 17.5–22.6 秒（两次），9 条同时跑（三个浏览器的三种选区）时 25.1–30.3 秒；拆成三条之前的一条
 * （只按单元格的选区）本机 21–25 秒、加压时 42 秒（M2-P6 复验 N7）。按最慢的一条留二十倍上下的余量，取 8 分钟：用 4 分钟时
 * 余量只剩十倍，加压时八倍，CI 慢几倍之后就贴着时限了。别的用例仍是 4 分钟，卡住时不必等更久
 */
export const SHORTCUT_SWEEP_TIMEOUT = 480_000

const SHEET = SHEET_TEMPLATE.sheets['sheet-1']
const GEOMETRY = {
  rowHeader: SHEET.rowHeader.width,
  columnHeader: SHEET.columnHeader.height,
  columnWidth: SHEET.defaultColumnWidth,
  rowHeight: SHEET.defaultRowHeight,
}

/**
 * Univer 挂载的容器（编辑器页的 #document-editor，作为 UniverUIPlugin 的 container 传入，SDK 把它登记为根容器）：
 * 页面的状态写在它的 data-editor-state 上；SDK 只派发目标在它（或别的登记过的容器）里的按键
 */
export const EDITOR_SURFACE = '#document-editor'

export function editorSurface(page: Page): Locator {
  return page.locator(EDITOR_SURFACE)
}

/** 编辑器页自己的页头（Univer 的功能区也是一个 header） */
function chrome(page: Page): Locator {
  return page.locator('#editor-chrome')
}

/**
 * 页头里看得见的状态（保存状态、只能查看、正在进入编辑……）：它不是读屏的播报区（M3-P4 设计 §3.9：例行的保存状态只改文字、不播报），
 * 播报区另见 headerAnnouncement
 */
export function saveStatus(page: Page): Locator {
  return chrome(page).getByRole('banner').locator('[data-slot="header-status"]')
}

/** 页头里读屏的播报区（role="status"，只播有意义的变化，播完 7 秒之后清空） */
export function headerAnnouncement(page: Page): Locator {
  return chrome(page).getByRole('banner').getByRole('status')
}

export function saveButton(page: Page): Locator {
  return chrome(page).getByRole('button', { name: '保存', exact: true })
}

/** 等编辑器就绪（渲染完成，可以输入），或者到 steady（渲染完成后 3 秒，之后才判断"打开是否被判定为有修改"） */
export async function waitForEditor(page: Page, stage: 'ready' | 'steady' = 'ready'): Promise<void> {
  await expect(editorSurface(page)).toHaveAttribute('data-editor-state', stage === 'steady' ? 'steady' : /^(?:ready|steady)$/, { timeout: 30_000 })
}

/**
 * 编辑器的容器上适配层写的 access（M3-P2 S3）：模式切换一律重建，每个编辑器以 read 或 edit 创建，开始挂载时写上。
 * 页面的状态（data-editor-state）在切换期间是 loading，所以 access 是 edit 而状态是 ready、steady 时，就是可编辑的编辑器就绪了
 */
const EDITOR_ACCESS = 'data-editor-access'

/** 页头里的"编辑"（阅读、能编辑时，M3-P2） */
export function enterEditButton(page: Page): Locator {
  return chrome(page).getByRole('banner').getByRole('button', { name: '编辑', exact: true })
}

/**
 * 页头里的"在此编辑"（M3-P5 设计 §3.7：持有者是自己——本浏览器的另一个标签页、另一台设备或浏览器——时换掉"编辑"，本人接管）；
 * 接手进行中同一个按钮说"正在接手…"，那边没能交出时说"仍在此编辑"
 */
export function takeOverHereButton(page: Page): Locator {
  return chrome(page).getByRole('banner').getByRole('button', { name: '在此编辑', exact: true })
}

/**
 * 页头里的"请求编辑"（M3-P5 设计 §3.6：持有者是别人、自己能编辑时换掉"编辑"）；同一个按钮之后说"正在请求…""取消请求""正在取消…"
 */
export function requestEditButton(page: Page): Locator {
  return chrome(page).getByRole('banner').getByRole('button', { name: '请求编辑', exact: true })
}

/** 页头里的"取消请求"（请求编辑在等待时，同一个按钮） */
export function cancelRequestButton(page: Page): Locator {
  return chrome(page).getByRole('banner').getByRole('button', { name: '取消请求', exact: true })
}

/**
 * 页头里的"强制接管"（M3-P5 设计 §3.8：阅读时、别人在编辑时、能强制接管时在"请求编辑"旁边）；强制接管的进入编辑中同一个按钮说"正在接管…"
 */
export function forceTakeOverButton(page: Page): Locator {
  return chrome(page).getByRole('banner').getByRole('button', { name: '强制接管', exact: true })
}

/** 进入编辑之后页头下面异常中断的说明（M3-P5 设计 §3.11：不打断的说明与"知道了"，不是 alert） */
export function interruptionNotice(page: Page): Locator {
  return chrome(page).locator('[data-slot="interruption-notice"]')
}

/** 页头里返回所在空间的链接（一直在：随状态消失的按钮上的焦点交给它） */
export function backLink(page: Page): Locator {
  return chrome(page).getByRole('banner').getByRole('link').first()
}

/** 焦点在哪里：body、页头与说明（#editor-chrome）里，或者别处（编辑器的输入框） */
export async function focusPlace(page: Page): Promise<'body' | 'chrome' | 'editor'> {
  return page.evaluate(() => {
    const active = document.activeElement
    if (active === null || active === document.body)
      return 'body'
    return document.querySelector('#editor-chrome')?.contains(active) === true ? 'chrome' : 'editor'
  })
}

/**
 * 持有者页头下面有人请求编辑时的提示（M3-P5 设计 §3.6）：带标题的分组（role="group"，名字是"[人名] 请求编辑这份文档"），里面"交出""继续编辑"
 * 与一行静态说明
 */
export function requestPrompt(page: Page): Locator {
  return chrome(page).getByRole('group', { name: /请求编辑这份文档$/ })
}

/** 页头之外一直在的读屏状态区（M3-P2 起阅读时的说明都在这里：谁在编辑、空闲释放与交出之后、"在此编辑"与请求编辑的进展） */
export function statusRegion(page: Page): Locator {
  return chrome(page).locator('[data-slot="status-region"]').first()
}

/** 阅读时页头里的一行静态说明（M3-P6，A14：已知限制"阅读者看到的是已保存的版本"在产品中可见） */
export const READING_NOTE = '阅读时显示的是已保存的版本，不是实时内容'

/** 页头里的那一行（普通的文字，不在读屏状态区里；只在阅读时有） */
export function readingNote(page: Page): Locator {
  return chrome(page).getByRole('banner').getByText(READING_NOTE, { exact: true })
}

/** 页头里的"退出编辑"（编辑时，M3-P2） */
export function exitEditButton(page: Page): Locator {
  return chrome(page).getByRole('banner').getByRole('button', { name: '退出编辑', exact: true })
}

/** 等以 access 创建的编辑器就绪（或 steady） */
export async function waitForEditorAccess(page: Page, access: 'read' | 'edit', stage: 'ready' | 'steady' = 'ready'): Promise<void> {
  await expect(editorSurface(page)).toHaveAttribute(EDITOR_ACCESS, access, { timeout: 30_000 })
  await waitForEditor(page, stage)
}

/**
 * 失去编辑权之后，另存副本或重新加载成功，按最新内容回到阅读。lost 中原来的编辑器已经是 read/ready，不能用它判断重建完成；
 * 先等失效说明消失（页面已完成 lost → reading），再核对新的只读编辑器。沿用编辑器重建的 30 秒时限。
 */
export async function waitForLostToReading(page: Page): Promise<void> {
  await expect(lostNotice(page)).toHaveCount(0, { timeout: 30_000 })
  await waitForEditorAccess(page, 'read')
}

/** 失去编辑权之后另存为副本：回到阅读之后，说明里新文档的 id（链接在新标签页打开它） */
export async function copiedDocumentId(page: Page): Promise<string> {
  await waitForLostToReading(page)
  const link = chrome(page).getByRole('status').filter({ hasText: '已另存为副本' }).getByRole('link', { name: '打开副本（新标签页）', exact: true })
  await expect(link).toBeVisible()
  return (await link.getAttribute('href') ?? '').split('/').at(-1) ?? ''
}

/** 编辑器容器的状态与 access、页头看得见的状态，一次读出：判断点下去的这一下开始了没有（DEF-096，support/connection-click.ts） */
async function switchSignals(page: Page): Promise<{ readonly state: string | null, readonly access: string | null, readonly status: string }> {
  return page.evaluate(({ surface, access }) => {
    const element = document.querySelector(surface)
    return {
      state: element?.getAttribute('data-editor-state') ?? null,
      access: element?.getAttribute(access) ?? null,
      status: document.querySelector('#editor-chrome [data-slot="header-status"]')?.textContent ?? '',
    }
  }, { surface: EDITOR_SURFACE, access: EDITOR_ACCESS })
}

/** 要先向服务端确认会话时页头的说法（点"编辑""退出编辑""保存"都可能先确认） */
const CHECKING_SESSION = '正在确认登录状态…'

/**
 * 阅读时页头里那一个按钮（"编辑""在此编辑""请求编辑"）点下去之后换成的说法：进行中，或者已经有了结果
 * （那边没能交出时"仍在此编辑"，请求在等时"取消请求"）
 */
const ENTER_PROGRESS = /^(?:正在进入编辑…|正在接手…|仍在此编辑|正在请求…|取消请求|正在取消…)$/

/**
 * 点进入编辑的按钮开始了的样子：点下去的那个事件里挂上交互屏障（容器 loading），或者已经是可编辑的编辑器；页头说正在确认登录状态、
 * 正在进入编辑；那个按钮换成了进行中的说法
 */
async function enteringStarted(page: Page): Promise<boolean> {
  const { state, access, status } = await switchSignals(page)
  if (state === 'loading' || access === 'edit' || status === CHECKING_SESSION || status === '正在进入编辑…')
    return true
  return chrome(page).getByRole('banner').getByRole('button', { name: ENTER_PROGRESS }).isVisible()
}

/** 点"退出编辑"开始了的样子：容器 loading，或者已经是只读的编辑器；页头说正在确认登录状态、正在退出编辑 */
export async function exitingStarted(page: Page): Promise<boolean> {
  const { state, access, status } = await switchSignals(page)
  return state === 'loading' || access === 'read' || status === CHECKING_SESSION || status === '正在退出编辑…'
}

/**
 * DEF-171：只用于组字中退出、故意让保存失败的用例。定时上传按测试夹具的默认设置暂停。
 * 保存失败得很快时，助手看页头的那一刻已经回到编辑、还有离线说明。既然当前文档的 PUT 已经到了，
 * 退出就确实开始过，不能按“离线时忽略了点击”再点一次。查询页面之后再读标记，覆盖查询期间到的请求。
 */
export async function blockExitSave(page: Page, documentId: string): Promise<{ readonly started: () => Promise<boolean>, readonly unblock: () => Promise<void> }> {
  const isContent = (url: URL): boolean => url.pathname === `/api/documents/${documentId}/content`
  let sawPut = false
  const handler = async (route: Route): Promise<void> => {
    if (route.request().method() !== 'PUT')
      return route.continue()
    sawPut = true
    await route.abort('internetdisconnected')
  }
  await page.route(isContent, handler)
  return {
    started: async () => await exitingStarted(page) || sawPut,
    unblock: async () => page.unroute(isContent, handler),
  }
}

/** 点"保存"开始了的样子：页头的保存状态是正在确认登录状态、保存中、已保存到云端，或只差公式的结果（修改都已存上） */
const SAVE_STARTED = new Set([CHECKING_SESSION, '保存中…', '已保存到云端', '公式结果尚未保存（算完之后自动保存）'])

async function saveStarted(page: Page): Promise<boolean> {
  return SAVE_STARTED.has((await switchSignals(page)).status)
}

/**
 * 点"编辑"，等可编辑的编辑器就绪（M3-P2：申请编辑权、以可编辑重建）。点下去的那个事件里页面就挂上交互屏障
 * （data-editor-state 变成 loading），所以之后等到的就绪是新建的那一个；进不去（被占用、不能编辑了）时等不到 edit，用例失败。
 * 点击时浏览器短暂离线、这一下被忽略的，等联网恢复之后再点一次（DEF-096）
 */
export async function enterEditing(page: Page, stage: 'ready' | 'steady' = 'ready'): Promise<void> {
  await clickToEdit(page, enterEditButton(page), '编辑', stage)
}

/** 点"在此编辑"（本人接管：那边先保存再交出），等可编辑的编辑器就绪；点击时短暂离线同"编辑"（DEF-096） */
export async function takeOverHere(page: Page, stage: 'ready' | 'steady' = 'ready'): Promise<void> {
  await clickToEdit(page, takeOverHereButton(page), '在此编辑', stage)
}

/**
 * 点阅读时页头里的那个按钮（name 是它此刻的说法："编辑"，或者同一个位置上的"在此编辑""请求编辑"：持有者是自己、别人已经不在编辑时
 * 随即进入），等可编辑的编辑器就绪；点击时短暂离线同"编辑"（DEF-096）
 */
export async function clickToEdit(page: Page, button: Locator, name: string, stage: 'ready' | 'steady' = 'ready'): Promise<void> {
  await clickEditEntry(page, button, name)
  await waitForEditorAccess(page, 'edit', stage)
}

/**
 * 只点进入编辑的按钮（阅读时页头里的那一个，或者恢复说明里的"恢复并编辑"），不等结果：之后可能进入编辑、也可能回到阅读，由调用方核对；
 * 点击时短暂离线同"编辑"（DEF-096）；press 是用键盘按的键（例如 'Enter'），省略时用鼠标点
 */
export async function clickEditEntry(page: Page, button: Locator, name: string, options: { readonly press?: string } = {}): Promise<void> {
  await clickNeedingConnection(page, button, name, { ...options, started: async () => enteringStarted(page) })
}

/**
 * 本机有没同步的修改时进入编辑：点界面此刻给出的那个入口，不等结果。编辑权空着时是恢复说明里的"恢复并编辑"；还在自己名下（离开时没能放开）
 * 时是页头的"在此编辑"，恢复说明里同时给"另存为副本"。交回点的是哪一个
 */
export async function confirmRecovery(page: Page): Promise<'restore' | 'takeover-self'> {
  const notice = page.locator('[data-slot="recovery-notice"]')
  const restore = notice.getByRole('button', { name: '恢复并编辑', exact: true })
  const takeover = takeOverHereButton(page)
  const enabled = async (button: Locator): Promise<boolean> => await button.isVisible() && await button.isEnabled()
  await expect.poll(async () => await enabled(restore) || await enabled(takeover)).toBe(true)
  if (await enabled(restore)) {
    await clickEditEntry(page, restore, '恢复并编辑')
    return 'restore'
  }
  await expect(notice.getByRole('button', { name: '另存为副本', exact: true })).toBeEnabled()
  await clickEditEntry(page, takeover, '在此编辑')
  return 'takeover-self'
}

/**
 * 点"退出编辑"，等只读的编辑器就绪（M3-P2：先保存、释放编辑权、以只读重建）；点击时短暂离线同"编辑"（DEF-096）。press 是用键盘按的键
 * （例如 'Enter'：焦点先移到按钮上），省略时用鼠标点
 */
export async function exitEditing(page: Page, stage: 'ready' | 'steady' = 'ready', options: { readonly press?: string } = {}): Promise<void> {
  await clickNeedingConnection(page, exitEditButton(page), '退出编辑', { ...options, started: async () => exitingStarted(page) })
  await waitForEditorAccess(page, 'read', stage)
}

/**
 * 不经指针开始退出编辑（M6-P3 S10）：调用"退出编辑"的 click()——只派发 click，没有 pointerdown、mousedown，焦点也不离开正文或单元格的隐藏输入框，
 * 同空闲释放、被接管这些不经点击的离开。不等退出完成；点击时短暂离线同"退出编辑"（DEF-096）
 */
export async function startExitInPlace(page: Page, started: () => Promise<boolean> = async () => exitingStarted(page)): Promise<void> {
  await clickNeedingConnection(page, exitEditButton(page), '退出编辑', {
    started,
    trigger: async () => exitEditButton(page).evaluate((button) => {
      if (!(button instanceof HTMLElement))
        throw new Error('"退出编辑"不是 HTML 元素')
      button.click()
    }),
  })
}

/** 扣住的释放编辑权的请求：seen 是请求到了没有（被扣住），letGo 放它照常发出 */
export interface HeldRelease {
  readonly seen: () => boolean
  readonly letGo: () => void
}

/**
 * 扣住本页释放编辑权的请求（DELETE …/edit-lease）：退出编辑停在释放这一步——已经保存与捕获，交互屏障挂着、还没以只读重建（M6-P3 S10）。
 * letGo 之后照常发出；别的请求原样放行
 */
export async function holdLeaseRelease(page: Page, documentId: string): Promise<HeldRelease> {
  let letGo: () => void = () => {}
  const held = new Promise<void>((resolve) => {
    letGo = resolve
  })
  let seen = false
  await page.route(`**/api/documents/${documentId}/edit-lease`, async (route) => {
    if (route.request().method() !== 'DELETE')
      return route.fallback()
    seen = true
    await held
    return route.fallback()
  })
  return { seen: () => seen, letGo: () => letGo() }
}

/**
 * 只打开、阅读（M3-P2：打开即阅读）：以只读创建的编辑器就绪，页头有了阅读时的样子（能编辑时有"编辑"，不能时"只能查看"）。
 * 查看者、别人正在编辑时打开的用例用它
 */
export async function openReader(page: Page, documentId: string, stage: 'ready' | 'steady' = 'ready'): Promise<void> {
  await page.goto(`/documents/${documentId}`)
  await whenReading(page, stage)
}

/**
 * 打开或刷新之后：以只读创建的编辑器就绪，页头有了阅读时的样子（载入的结果在编辑器就绪之后一刻才交给页头）——能编辑时"编辑"，持有者是自己时
 * "在此编辑"、别人时"请求编辑"（M3-P5），不能编辑时"只能查看"
 */
async function whenReading(page: Page, stage: 'ready' | 'steady'): Promise<void> {
  await waitForEditorAccess(page, 'read', stage)
  await expect(enterEditButton(page).or(takeOverHereButton(page)).or(requestEditButton(page)).or(saveStatus(page).filter({ hasText: /^只能查看$/ }))).toBeVisible()
}

/** 打开并进入编辑（M3-P2：打开即阅读，点"编辑"才进入编辑）：要在编辑器里改内容、保存的用例用它 */
export async function openAndEnterEditing(page: Page, documentId: string, stage: 'ready' | 'steady' = 'ready'): Promise<void> {
  await page.goto(`/documents/${documentId}`)
  await whenReading(page, 'ready')
  await enterEditing(page, stage)
}

/** 刷新之后进入编辑（刷新出来的页面同样先阅读） */
export async function reloadAndEnterEditing(page: Page, stage: 'ready' | 'steady' = 'ready'): Promise<void> {
  await page.reload()
  await whenReading(page, 'ready')
  await enterEditing(page, stage)
}

/** 在列表页点"新建表格"，整页打开编辑器页（?edit=new：刚建好的直接进入编辑，进入之后地址里去掉它）；返回新文档的 id */
export async function createSheetThroughUi(page: Page): Promise<string> {
  await page.goto('/')
  await createFromList(page, '新建表格')
  await expect(page).toHaveURL(/\/documents\/[\da-f-]{36}$/)
  return new URL(page.url()).pathname.split('/').at(-1) ?? ''
}

/**
 * 在已经打开的列表页点"新建表格"或"新建文字文档"，等新文档在编辑器页进入编辑（?edit=new）。
 * 点击时短暂离线、这一下被忽略的，等联网恢复之后再点一次（DEF-096；开始了的样子是按钮换成"正在新建…"或者整页换了地址）
 */
export async function createFromList(page: Page, label: '新建表格' | '新建文字文档', stage: 'ready' | 'steady' = 'ready'): Promise<void> {
  await clickNeedingConnection(page, page.getByRole('button', { name: label, exact: true }), label)
  await waitForEditorAccess(page, 'edit', stage)
}

/** A1 写法 → 从 0 开始的行号与列号（只用到单个字母的列） */
function cellPosition(a1: string): { row: number, column: number } {
  const match = /^([A-Z])(\d+)$/.exec(a1)
  if (match === null)
    throw new Error(`不支持的单元格写法：${a1}`)
  return { row: Number(match[2]) - 1, column: (match[1] ?? 'A').charCodeAt(0) - 'A'.charCodeAt(0) }
}

/** 表格的主画布 */
export function sheetCanvas(page: Page): Locator {
  return page.locator('canvas[id^="univer-sheet-main-canvas_"]')
}

/** 单元格的中心在画布上的位置（按模板的默认行高列宽算） */
function cellPoint(a1: string): { x: number, y: number } {
  const { row, column } = cellPosition(a1)
  return {
    x: GEOMETRY.rowHeader + column * GEOMETRY.columnWidth + GEOMETRY.columnWidth / 2,
    y: GEOMETRY.columnHeader + row * GEOMETRY.rowHeight + GEOMETRY.rowHeight / 2,
  }
}

/** 每个页面上一次点的是哪一格、有没有挪开 */
const lastClicks = new WeakMap<Page, { readonly a1: string, readonly isShifted: boolean }>()

/**
 * 点击单元格。接连点同一格时，第二次往左挪几个像素，还在这一格里：SDK 把 500 毫秒内、相距不到 2 像素的两次点击当成双击，
 * 会打开编辑框，接着键入的字跟在原来的内容后面
 */
export async function selectCell(page: Page, a1: string, options: { button?: 'left' | 'right' } = {}): Promise<void> {
  const last = lastClicks.get(page)
  const isShifted = last?.a1 === a1 && !last.isShifted
  lastClicks.set(page, { a1, isShifted })
  const { x, y } = cellPoint(a1)
  await sheetCanvas(page).click({ button: options.button, position: { x: isShifted ? x - 8 : x, y } })
}

/** 鼠标移到单元格上（例如让批注的浮层弹出来）。force 的含义同 openCellEditor */
export async function hoverCell(page: Page, a1: string, options: { force?: boolean } = {}): Promise<void> {
  await sheetCanvas(page).hover({ position: cellPoint(a1), force: options.force })
}

/**
 * 双击单元格，打开单元格编辑器（不键入）。force 为真时不做可操作性的检查，直接发出鼠标事件
 * （就绪之前的用例：编辑器页的交互屏障会把它们拦下）
 */
export async function openCellEditor(page: Page, a1: string, options: { force?: boolean } = {}): Promise<void> {
  await sheetCanvas(page).dblclick({ position: cellPoint(a1), force: options.force })
}

/** 选中一个区域：点击起点，按住 Shift 点击终点 */
export async function selectRange(page: Page, from: string, to: string): Promise<void> {
  await selectCell(page, from)
  await page.keyboard.down('Shift')
  await selectCell(page, to)
  await page.keyboard.up('Shift')
}

/** 切到功能区的一个标签页，返回它的工具栏 */
export async function ribbon(page: Page, tab: '开始' | '插入' | '公式' | '数据' | '视图'): Promise<Locator> {
  await page.getByRole('tab', { name: tab, exact: true }).click()
  const toolbar = page.getByRole('toolbar', { name: tab })
  await expect(toolbar).toBeVisible()
  return toolbar
}

/** 选中单元格，键入内容；commit 为真时按回车提交（选区随之下移） */
export async function typeInCell(page: Page, a1: string, text: string, commit = true): Promise<void> {
  await selectCell(page, a1)
  await page.keyboard.type(text)
  if (commit)
    await page.keyboard.press('Enter')
}

/** 工作表标签栏里的一个标签（功能区的标签页也是 role="tab"，例如"数据"，按标签栏限定） */
export function sheetTab(page: Page, name: string): Locator {
  return page.getByRole('tablist', { name: '工作表标签页' }).getByRole('tab', { name, exact: true })
}

/** 在工作表标签栏新加一张表（成为当前的表）。这个按钮没有可访问的名称，按 Univer 的组件标记定位 */
export async function appendSheet(page: Page): Promise<void> {
  await page.locator('button[data-u-comp="sheet-bar-append-button"]').first().click()
}

/** 页面此刻会不会拦下离开（派发一次可以取消的 beforeunload，看页面有没有阻止它）：本页还有没保存、没另存为副本的内容时拦下 */
export async function wouldPromptOnLeave(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  })
}

/**
 * 用查找核对表格里有这段文字，找到 1 处（画布上的字读不出来）：只读时照常能查找，没有工具栏时点一下表格、按查找的快捷键。
 * 用来核对以只读重建之后显示的是哪一份内容（失去编辑权之后是本页的，放弃或另存为副本之后是服务器上的）。
 * 先等编辑器到 steady：查找的快捷键要等查找的提供方注册之后才可用，SDK 在它的 Steady 阶段才注册（support/read-only.ts 的 OPENED）
 */
export async function expectFoundOnce(page: Page, text: string): Promise<void> {
  await waitForEditor(page, 'steady')
  await selectCell(page, 'C3')
  await pressUniverShortcut(page, 'F')
  const find = page.getByRole('dialog', { name: '查找' })
  await find.getByRole('textbox', { name: '输入查找内容' }).fill(text)
  await find.getByRole('textbox', { name: '输入查找内容' }).press('Enter')
  await expect(find).toContainText('1/1')
  await find.getByRole('button', { name: 'Close' }).click()
  await expect(find).toBeHidden()
}

/** 点保存并等到"已保存到云端"；点击时浏览器短暂离线、这一下被忽略的，等联网恢复之后再点一次（DEF-096） */
export async function saveAndWait(page: Page): Promise<void> {
  await clickNeedingConnection(page, saveButton(page), '保存', { started: async () => saveStarted(page) })
  await expect(saveStatus(page)).toHaveText('已保存到云端')
}

/**
 * 按保存的快捷键（Cmd/Ctrl+S，编辑器页自己的）并等到"已保存到云端"。快捷键与页头的"保存"是同一个保存：按下的时候离线就不上传，
 * 页头说已离线、等待同步，测试构建暂停了定时的上传，联网之后不会自己存（DEF-096）。认出这种情形时等联网恢复、"保存"重新可用，再按一次；
 * 焦点留在原处，不移到按钮上（第一下时可能还在开着的单元格编辑器里：按下时单元格随即提交，这一下被忽略也一样，再按时它已经关了）。
 * 开始了的样子同 saveAndWait
 */
export async function saveByShortcutAndWait(page: Page): Promise<void> {
  await clickNeedingConnection(page, saveButton(page), '保存（Cmd/Ctrl+S）', { trigger: async () => page.keyboard.press('ControlOrMeta+s'), started: async () => saveStarted(page) })
  await expect(saveStatus(page)).toHaveText('已保存到云端')
}

/** 一次保存：本页上传的正文（gzip 解压之后的快照原文，就是本页捕获的内容）与服务端的回答 */
export interface SaveExchange {
  readonly uploaded: string
  readonly answer: SaveContentResponse
}

/**
 * 点保存并等到"已保存到云端"，取下这次保存上传的正文与服务端的回答（M3-P3 设计 §3.11）：内容与服务器上的相同时服务端回答 unchanged、
 * 不存这次的字节，"本页捕获的是什么"要看上传的正文，不能再看服务器上的
 */
export async function saveAndCapture(page: Page): Promise<SaveExchange> {
  const responded = page.waitForResponse(response => isSaveRequest(response.request()))
  await saveAndWait(page)
  const response = await responded
  expect(response.status(), await response.text()).toBe(200)
  const body = response.request().postDataBuffer()
  if (body === null)
    throw new Error('保存的请求里没有正文')
  return { uploaded: gunzipSync(body).toString('utf8'), answer: saveContentResponseSchema.parse(await response.json()) }
}

/** 页头之外说明谁在编辑的读屏状态区（M3-P1；M3-P2 起阅读时随编辑状态更新）：别处正在编辑这份文档时有内容 */
export function editingNotice(page: Page): Locator {
  return statusRegion(page).filter({ hasText: '正在编辑这份文档' })
}

/** 写进正则的一段原文 */
function literal(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * editingNotice 里"别人正在编辑"的说明（M3-P2：阅读时能不能编辑都显示）：人名（登录名在前，support/people.ts）、最后活动几分钟之前
 * （刚刚操作过时是"不到 1 分钟"，用例慢的时候可能过了一分钟）；能编辑的人另说现在只能阅读，查看者不说（页头已经说只能查看）
 */
export function editingBy(person: Parameters<typeof shownName>[0], canEdit: boolean): RegExp {
  return new RegExp(`^${literal(shownName(person))} 正在编辑这份文档（最后活动(?:不到 1| \\d+) 分钟前）${canEdit ? '，你现在只能阅读' : ''}$`)
}

/** 失去编辑权之后的说明（M3-P2：原因、本页的修改有没有保存，"另存为副本""放弃本页的修改""重新加载"） */
export function lostNotice(page: Page): Locator {
  return chrome(page).getByRole('alert').filter({ hasText: /^编辑权已失效/ })
}

/** 保存的请求（PUT …/content?…）：心跳续租也是 PUT（…/edit-lease），核对"发没发保存"时要分开 */
export function isSaveRequest(request: Request): boolean {
  return request.method() === 'PUT' && new URL(request.url()).pathname.endsWith('/content')
}

/**
 * 重开用例的准备：通过公开“退出编辑”保存并释放，核对服务端后再到空白页，保证下一次 ?edit=new 能取得编辑权。
 * macOS WebKit 的 OPFS 隔离也安装路由，导航 keepalive 因此不能保证送达；准备步骤不再依赖卸载请求。
 * 原生刷新与关闭的尽力释放仍由 edit-mode/lease-acquire 的独立故事核对。
 */
export async function leaveEditor(page: Page, documentId: string): Promise<void> {
  await exitEditing(page)
  await expect.poll(async () => editLeaseEndReason(documentId)).toBe('released')
  await page.goto('about:blank')
}

/**
 * 关掉编辑页，放开编辑权的那次请求送不到服务端（断着网关页、浏览器没来得及发）：编辑权还记在这一页名下，等服务端按到期收回。
 * 先像离开页面那样派发 pagehide，看着放开的请求失败，再关页（放开只发一次，关页时不再发）。不能只是断着网直接关：关页时发的保活请求，
 * 可能赶上随后恢复的联网送到服务端（M6-P6，WebKit 27.2 上碰到）
 */
export async function closeWithoutRelease(page: Page, documentId: string): Promise<void> {
  const path = `/api/documents/${documentId}/edit-lease`
  await page.route(url => url.pathname === path, async route => route.request().method() === 'DELETE' ? route.abort('internetdisconnected') : route.fallback())
  const release = page.waitForEvent('requestfailed', request => request.method() === 'DELETE' && new URL(request.url()).pathname === path)
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await release
  await page.close()
  expect(await editLeaseEndReason(documentId), '编辑权没有放开').toBeNull()
}

/**
 * 记下这个页面之后发出的释放编辑权（DELETE …/edit-lease）的请求（地址），按先后。续上只在换过登录时先释放本页那一代
 * （M3-P5 审查 A3：到期、代次过时的直接申请），用例据此核对续上的过程里有没有释放
 */
export function recordLeaseReleases(page: Page, documentId: string): string[] {
  const releases: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'DELETE' && new URL(request.url()).pathname === `/api/documents/${documentId}/edit-lease`)
      releases.push(request.url())
  })
  return releases
}

/**
 * 拦下这个页面的心跳续租（M3-P1）：续租一律按断网处理——页面照常隔 10 秒重试；M4-P2 起连接变成 unresponsive，暂停向云端保存。
 * 核对保存那一步的用例用它：心跳也会得知失去访问、登录失效，赶在保存之前说明编辑权已失效（页面这样做是对的，
 * 但那就不是这条用例要核对的那一步了，结果还取决于心跳恰好落在哪里）。申请与释放照常
 */
export async function blockLeaseRenewals(page: Page): Promise<{ readonly unblock: () => Promise<void> }> {
  const pattern = '**/api/documents/*/edit-lease'
  const handler = async (route: Route): Promise<void> => route.request().method() === 'PUT' ? route.abort('internetdisconnected') : route.continue()
  await page.route(pattern, handler)
  return { unblock: async () => page.unroute(pattern, handler) }
}

/**
 * 拦下这个页面的保存（PUT …/content）：一律按断网失败，心跳、申请、释放与读取照常；unblock 之后照常（M3-P5：空闲释放时保存失败、留在编辑）。
 * 生产构建里自动保存照常重试，同样被拦下
 */
export async function blockSaves(page: Page): Promise<{ readonly unblock: () => Promise<void> }> {
  const pattern = '**/api/documents/*/content?*'
  const handler = async (route: Route): Promise<void> => route.request().method() === 'PUT' ? route.abort('internetdisconnected') : route.continue()
  await page.route(pattern, handler)
  return { unblock: async () => page.unroute(pattern, handler) }
}

/**
 * 只给这一个页面装（载入之前）：吞掉交接频道（nerve-office:doc:<documentId>，BroadcastChannel）的消息——"旧标签页不响应"（冻结、Safari 暂停了
 * 后台页面、页面卡住；Playwright 模拟不了真正的冻结，M3-P5 探索 §3.3 第 8 条）。页面用 addEventListener('message') 收（same-browser.ts），
 * 这里不让它挂上；别的频道（会话的）照常。只改浏览器的 BroadcastChannel，生产构建里同样成立
 */
export async function deafenHandover(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const Original = BroadcastChannel
    window.BroadcastChannel = class extends Original {
      override addEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void {
        if (type === 'message' && this.name.startsWith('nerve-office:doc:'))
          return
        super.addEventListener(type, listener, options)
      }
    }
  })
}

/**
 * 这一个标签页"断网、休眠"（同一个浏览器上下文里的别的页面照常）：保存（PUT …/content）与心跳续租（PUT …/edit-lease）一律按断网失败，
 * 申请、释放与读取照常；reconnect 之后照常。M3-P4 起修改自动保存：生产构建里停 2 秒就上传、失败了自动重试（测试构建的夹具暂停了定时的上传，
 * 生产镜像里没有这个控制）。要"本页的修改在编辑权中断时还没存上"的用例，在修改之前用它断开这一页——两种构建里修改都到不了服务端，
 * 之后的说法（没有保存、另存为副本）一样。只拦心跳、不拦保存的用 blockLeaseRenewals。
 * 断开期间生产构建里的自动保存在重试，页头可能是"保存失败，稍后自动重试"；恢复之后先发出的可能是它的重试，不一定是用例按的保存：
 * 恢复之后按保存用快捷键（编辑权随之失效、保存按钮没了时它什么也不做），不点按钮
 */
export async function disconnectTab(page: Page): Promise<{ readonly reconnect: () => Promise<void> }> {
  const content = '**/api/documents/*/content?*'
  const lease = '**/api/documents/*/edit-lease'
  const handler = async (route: Route): Promise<void> => route.request().method() === 'PUT' ? route.abort('internetdisconnected') : route.continue()
  await page.route(content, handler)
  await page.route(lease, handler)
  return {
    reconnect: async () => {
      await page.unroute(content, handler)
      await page.unroute(lease, handler)
    },
  }
}

/**
 * disconnectTab 断开的一页，编辑权已经被别人接手：恢复（reconnect）之后按保存，等到服务器告诉它（409）。
 * 恢复之后不是当即就问：页面按 2、4、8……秒的间隔重试，断开得越久等得越久，光这一段就可能超过断言默认的 5 秒
 * （M6-P6 实施记录，托管 Mac #33 的 conflict.spec.ts）。失去编辑权的说明从得知的这一刻起，照断言自己的时限等
 */
export async function saveAfterLosingLease(page: Page, documentId: string, reconnect: () => Promise<void>): Promise<void> {
  await Promise.all([
    page.waitForResponse(response => response.status() === 409 && new URL(response.url()).pathname.startsWith(`/api/documents/${documentId}/`), { timeout: 60_000 }),
    reconnect().then(async () => page.keyboard.press('ControlOrMeta+s')),
  ])
}

/** 拨钟的一步（毫秒）：远小于页面给编辑权请求设的 10 秒时限（editor-api.ts 的 LEASE_REQUEST_TIMEOUT_MS） */
const LEASE_CLOCK_STEP_MS = 500

/**
 * disconnectTab 断开的一页恢复（reconnect）之后，由下一次真实续租得知旧租约失效（409 EDIT_LEASE_LOST）；只认本次等待开始后发出的请求。
 * 逐段拨到下一次心跳（至多一个心跳间隔），续租已发出就不再拨。一跳 10 秒会让页面此刻在途的请求（续租得到 409 之后的重新申请）
 * 当即到达页面的 10 秒时限，被页面取消、按网络失败处理，失效说明要等再下一次心跳：连上的那一刻心跳刚好到点时就是这样
 * （M5-P8 实施记录“第 7 轮产物的只读分析”的 conflict.spec.ts；M6-P2 实施记录“最终一轮”的 handover-same-browser.spec.ts）。
 * 写法同 handover-takeover.spec.ts 的“已在途就不拨时间；逐段到点”
 */
export async function awaitLostLeaseHeartbeat(page: Page, documentId: string, reconnect: () => Promise<void>): Promise<void> {
  const sent = new Set<Request>()
  const record = (request: Request): void => {
    if (request.method() === 'PUT' && new URL(request.url()).pathname === `/api/documents/${documentId}/edit-lease`)
      sent.add(request)
  }
  page.on('request', record)
  try {
    const answered = page.waitForResponse(response => sent.has(response.request()))
    await reconnect()
    let advanced = 0
    await expect.poll(async () => {
      if (sent.size === 0 && advanced < EDIT_LEASE_HEARTBEAT_SECONDS * 1_000) {
        await page.clock.fastForward(LEASE_CLOCK_STEP_MS)
        advanced += LEASE_CLOCK_STEP_MS
      }
      return sent.size
    }, { message: '旧页的下一次续租已发出', intervals: [50] }).toBeGreaterThan(0)
    const response = await answered
    expect(response.status(), await response.text()).toBe(409)
    expect(await response.json()).toMatchObject({ error: { code: 'EDIT_LEASE_LOST' } })
  }
  finally {
    page.off('request', record)
  }
}

export interface SavedContent {
  /** 快照的 JSON 原文（接口原样下发的 gzip 解压之后） */
  readonly text: string
  readonly revision: number
  readonly snapshot: Workbook
}

interface CustomRange {
  readonly rangeType: number
  readonly rangeId?: string
  readonly properties?: { readonly url?: string }
}

interface Paragraph {
  readonly startIndex: number
  readonly paragraphId?: string
}

interface Cell {
  readonly v?: unknown
  readonly f?: string
  readonly s?: unknown
  readonly t?: number
  /** 富文本（例如自动识别出的链接） */
  readonly p?: { readonly body?: { readonly dataStream?: string, readonly customRanges?: readonly CustomRange[], readonly paragraphs?: readonly Paragraph[] } }
}

export interface Workbook {
  readonly id: string
  readonly sheetOrder: readonly string[]
  readonly styles: Readonly<Record<string, Record<string, unknown>>>
  readonly sheets: Readonly<Record<string, { name: string, cellData: Readonly<Record<string, Readonly<Record<string, Cell>>>> }>>
  readonly resources: readonly { name: string, data: string }[]
}

/** 服务器上的当前内容（用这个页面的会话 Cookie 请求） */
export async function savedContent(page: Page, documentId: string): Promise<SavedContent> {
  const response = await page.request.get(`/api/documents/${documentId}/content`)
  expect(response.status(), await response.text()).toBe(200)
  const text = await response.text()
  return { text, revision: revisionFromEtag(response.headers().etag) ?? 0, snapshot: JSON.parse(text) as Workbook }
}

/** 快照里一项资源的数据（JSON 解析之后；空串是 undefined） */
export function resourceOf(snapshot: Workbook, name: string): unknown {
  const data = snapshot.resources.find(resource => resource.name === name)?.data
  return data === undefined || data === '' ? undefined : JSON.parse(data) as unknown
}

/** 快照里某张工作表（默认第一张）的一个单元格 */
export function cellOf(snapshot: Workbook, a1: string, sheetId = snapshot.sheetOrder[0] ?? ''): Cell | undefined {
  const { row, column } = cellPosition(a1)
  return snapshot.sheets[sheetId]?.cellData[row]?.[column]
}

/** 经接口新建一份文档（不经界面）：表格或文字文档（M6-P2 S7 起） */
export async function createDocumentThroughApi(page: Page, type: CreatableDocumentType, title?: string): Promise<string> {
  const session = await page.request.get('/api/auth/session')
  const { csrfToken } = await session.json() as { csrfToken: string }
  const response = await page.request.post('/api/documents', {
    data: { type, requestId: crypto.randomUUID(), ...(title === undefined ? {} : { title }) },
    headers: { 'origin': e2eOrigin(), 'x-csrf-token': csrfToken },
  })
  expect(response.status(), await response.text()).toBe(201)
  return (await response.json() as { id: string }).id
}

/** 经接口新建一份表格（不经界面） */
export async function createSheetThroughApi(page: Page, title?: string): Promise<string> {
  return createDocumentThroughApi(page, 'sheet', title)
}
