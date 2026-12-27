// 文字文档编辑器页的装配（M6-P2 S4 spec §5）：通用页面加文字文档的空扩展。用真实的会话层（createEditorPage）、文字文档的组装
// （docPageAssembler）与假的文字文档编辑器核对：
// - 载入详情之后选中文字文档的装配，页面走通载入、阅读、进入编辑、保存、退出编辑与卸载；
// - 编辑器的工厂收到的只有槽位给的与页面绑定的：创建的选项是空的（进入编辑时服务端说"公式待更新"也不带表格的重算）；
// - 编辑模式的扩展什么也不加：视图里没有扩展的部分，保存的状态机不当作有公式待补存，不挡动作；
// - 页面扩展的挂点什么也不做、不挡；交给使用方的成员只有页头的插槽（doc-chrome.tsx）。
// 通用页面本身的行为由 document-editor/editor-page.test.ts 核对；表格的装配由 sheet-editor/sheet-editor-page.test.ts 核对
import type { AcquiredEditLease, DocumentDetail, EditRequestOutcome, HandedOverEditLease, RenewedEditLease, SaveContentResponse, SessionResponse } from '@nerve-office/contracts'
import type { DocEditor, ImageInputState } from '../../editor/doc.ts'
import type { RecoveryReader } from '../../shared/local-drafts/recovery-reader.ts'
import type { AutosaveTuning, EditorPageApi, FetchedEditStatus, LoadedContent } from '../document-editor/index.test-support.ts'
import type { EditorPage } from '../document-editor/index.ts'
import type { DocEditModeExtra } from './doc-edit-mode.ts'
import type { CreateDocPageEditor, DocEditorPageMembers } from './doc-editor-page.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clientFormatOf } from '../../shared/api/client-format.ts'
import { setCsrfToken } from '../../shared/api/index.ts'
import { fakeLeaseClock, settle } from '../../shared/outbox/fake-lease-clock.test-support.ts'
import { createEditorPage, fakeBrowser, memoryIssuedRequest, sameBrowserFor } from '../document-editor/index.test-support.ts'
import { DEFAULT_AUTOSAVE_LIMITS } from '../document-editor/index.ts'
import { docChrome } from './doc-chrome.tsx'
import { docPageAssembler } from './doc-editor-page.ts'

const DOCUMENT_ID = '0199a2c4-1f2e-7a3b-8c4d-5e6f7a8b9c0d'
const TOKEN = 'L'.repeat(43)

const ALICE: SessionResponse = {
  user: { id: '0199a2c4-1f2e-7a3b-8c4d-00000000000a', username: 'alice', displayName: '爱丽丝', systemRole: 'member' },
  personalSpace: { id: '0199a2c4-2a3b-7c4d-9e5f-00000000000a', name: '爱丽丝' },
  csrfToken: 'csrf-alice',
  features: { localDraftsEnabled: true },
}

const DETAIL: DocumentDetail = {
  id: DOCUMENT_ID,
  title: '周记',
  type: 'doc',
  createdAt: '2026-11-27T01:00:00.000Z',
  updatedAt: '2026-11-27T02:00:00.000Z',
  spaceId: ALICE.personalSpace.id,
  space: { id: ALICE.personalSpace.id, type: 'personal' },
  folderId: null,
  accessVia: 'space',
  revision: 3,
  profile: 'doc@1',
  formatVersion: 1,
  sdkVersion: '1.0.1',
  formulasPending: false,
  permissions: { canEdit: true, canViewHistory: true, canClearHistory: false, canRename: true, canMoveWithinSpace: true, canMoveAcrossSpaces: false, canCopy: true, canDelete: true, canShare: false, canTakeOver: true },
}

/** 快照：正文就是 body 这一项（假的编辑器原样捕获；会话层不按结构核对） */
function textOf(body: string): string {
  return JSON.stringify({ body })
}

const LOADED: LoadedContent = { snapshot: textOf('载入的'), revision: 3 }
/** 申请到的编辑租约：服务端说“公式待更新”——文字文档没有公式，扩展不当回事（见下面的用例） */
const ACQUIRED: AcquiredEditLease = { token: TOKEN, writeEpoch: 7, revision: 3, source: null, expiresAt: '2026-11-27T03:01:30.000Z', interruption: null, formulasPending: true }
const RENEWED: RenewedEditLease = { expiresAt: '2026-11-27T03:01:40.000Z', request: null, localKeyVersion: null }
const SAVED: SaveContentResponse = { revision: 4, savedAt: '2026-11-27T03:00:00.000Z', unchanged: false }
const HANDED_OVER: HandedOverEditLease = { reservedFor: { id: '0199a2c4-1f2e-7a3b-8c4d-00000000000b', username: 'bob', displayName: '鲍勃' }, reservedUntil: '2026-11-27T03:03:00.000Z' }
const REQUEST_PENDING: EditRequestOutcome = { kind: 'pending', id: '0199a2c4-1f2e-7a3b-8c4d-0000000000f1', requestedAt: '2026-11-27T03:01:00.000Z', expiresAt: '2026-11-27T03:11:00.000Z', holder: { holder: HANDED_OVER.reservedFor, lastActiveAt: '2026-11-27T03:00:00.000Z', sameUser: false, sameSession: false } }

function status(revision: number): FetchedEditStatus {
  return { status: { revision, editor: null, canEdit: true, canTakeOver: true, formulasPending: false, request: null, reservation: null, interruption: null }, serverTime: undefined }
}

/** 页面视图里与类型无关的各项（会话层 EditorPageBaseView 的键）：文字文档的视图不多任何一项 */
const BASE_VIEW_KEYS = ['autosave', 'confirmingSession', 'connection', 'detailProblem', 'detailRefreshing', 'imageOperation', 'imageProblem', 'load', 'localSave', 'mode', 'recovery', 'save', 'session', 'sessionEndedReason', 'sessionProblem', 'surface']
/** 工厂收到的：槽位给的（快照、访问方式、视图状态）加上页面的绑定（容器、页面界面、图片的读取许可与三个回调），没有创建的选项 */
const FACTORY_INPUT_KEYS = ['access', 'container', 'imageAccess', 'onImageFailure', 'onImageOperation', 'onImageOperationFailure', 'pageUi', 'snapshot', 'viewState']

type FactoryInput = Parameters<CreateDocPageEditor>[0]

interface FakeDocEditor {
  readonly input: FactoryInput
  disposed: boolean
  /** 改一处：正文换成 body，修改序号加一 */
  readonly edit: (body: string) => void
}

function listen(listeners: Set<() => void>) {
  return (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
}

/** 假的文字文档编辑器：表格专属的成员按固定值回答（同适配层的 DocEditor），视图状态恒为 undefined */
function fakeFactory() {
  const created: FakeDocEditor[] = []
  const createEditor = vi.fn(async (input: FactoryInput): Promise<DocEditor> => {
    let content = input.snapshot
    let seq = 0
    const changes = new Set<() => void>()
    const fake: FakeDocEditor = {
      input,
      disposed: false,
      edit: (body) => {
        content = textOf(body)
        seq += 1
        changes.forEach(listener => listener())
      },
    }
    created.push(fake)
    return {
      unitId: 'doc-unit',
      changeSeq: () => seq,
      onChange: listen(changes),
      lifecycle: () => 'rendered',
      onLifecycle: () => () => {},
      isCellEditing: () => false,
      uncommittedInput: () => 'none',
      onUncommittedInputChange: () => () => {},
      commitCellEditing: async () => true,
      settleFormulas: async () => 'settled',
      formulasSettled: () => true,
      onFormulaProgress: () => () => {},
      composing: () => false,
      onCompositionChange: () => () => {},
      settlePanels: async () => {},
      settleInput: () => {},
      capture: () => content,
      viewState: () => undefined,
      openCheck: { ok: true },
      dispose: async () => {
        fake.disposed = true
      },
    }
  })
  return {
    createEditor,
    created,
    last: (): FakeDocEditor => {
      const fake = created.at(-1)
      if (fake === undefined)
        throw new Error('还没有创建编辑器')
      return fake
    },
  }
}

/** 本机没有草稿（独立 Reader 的测试接缝：不经 IndexedDB 与 Worker） */
function absentReader(): RecoveryReader {
  return {
    observe: async () => ({ kind: 'observed', observation: { key: { userId: ALICE.user.id, documentId: DOCUMENT_ID }, id: 'absent' }, record: { kind: 'absent' }, writer: undefined }),
    refreshKey: async () => ({ kind: 'failed', error: { name: 'UnexpectedRefresh', message: '无草稿不需刷新密钥' } }),
    remove: async () => ({ kind: 'absent' }),
    notices: async () => ({ kind: 'notices', notices: [] }),
    clearNotice: async () => ({ kind: 'absent' }),
    dispose: () => {},
  }
}

/** 这个用例建过的页面：用例结束时卸载 */
const pages: { dispose: () => void }[] = []

afterEach(() => {
  for (const page of pages.splice(0))
    page.dispose()
  setCsrfToken(undefined)
})

function setup() {
  const factory = fakeFactory()
  const surface = document.createElement('div')
  const chrome = document.createElement('header')
  const time = fakeLeaseClock()
  const editLease = {
    acquire: vi.fn(async (): Promise<AcquiredEditLease> => ACQUIRED),
    renew: vi.fn(async (): Promise<RenewedEditLease> => RENEWED),
    release: vi.fn(async (): Promise<void> => {}),
    handOver: vi.fn(async (): Promise<HandedOverEditLease> => HANDED_OVER),
    decline: vi.fn(async (): Promise<void> => {}),
  }
  const editRequest = {
    send: vi.fn(async (): Promise<EditRequestOutcome> => REQUEST_PENDING),
    renew: vi.fn(async (): Promise<EditRequestOutcome> => REQUEST_PENDING),
    cancel: vi.fn(async (): Promise<void> => {}),
  }
  const api = {
    session: vi.fn(async (): Promise<SessionResponse> => ALICE),
    document: vi.fn(async (): Promise<DocumentDetail> => DETAIL),
    content: vi.fn(async (): Promise<LoadedContent> => LOADED),
    contentIfChanged: vi.fn(async (): Promise<LoadedContent> => LOADED),
    editStatus: vi.fn(async (): Promise<FetchedEditStatus> => status(3)),
    save: vi.fn<EditorPageApi['save']>(async () => SAVED),
    conflictCopy: vi.fn(async () => ({ ...DETAIL, id: '0199a2c4-1f2e-7a3b-8c4d-0000000000c1', revision: 1, replayed: false })),
    reportOpenCheck: vi.fn(async (): Promise<void> => {}),
    editLease: vi.fn(() => editLease),
    editRequest: vi.fn(() => editRequest),
  } satisfies EditorPageApi
  const tuning: AutosaveTuning = { limits: () => DEFAULT_AUTOSAVE_LIMITS, held: () => true, onChange: () => () => {} }
  const browser = fakeBrowser()
  const reportError = vi.fn()
  const page: EditorPage<DocEditorPageMembers, DocEditModeExtra, ImageInputState> = createEditorPage({
    localDrafts: { supported: () => false },
    recoveryReader: absentReader,
    documentId: DOCUMENT_ID,
    surface,
    chrome,
    api,
    assemblies: { doc: { format: clientFormatOf('doc'), load: async () => docPageAssembler(factory.createEditor) } },
    page: { assign: vi.fn(), replace: vi.fn(), reload: vi.fn() },
    sessionChannel: { announce: () => {}, subscribe: () => () => {}, close: () => {} },
    clock: time.clock,
    visibility: { hidden: () => false, onChange: () => () => {} },
    network: { online: () => true, onChange: () => () => {} },
    activity: { subscribe: () => () => {} },
    sameBrowser: documentId => sameBrowserFor(documentId, browser.tab('page')),
    pendingSave: () => ({ write: vi.fn(), read: vi.fn(() => undefined), clear: vi.fn() }),
    issuedRequest: () => memoryIssuedRequest(DOCUMENT_ID).marker,
    autosaveControl: { tuning },
    editIntent: { requested: false, clear: vi.fn() },
    currentPath: () => `/documents/${DOCUMENT_ID}`,
    newId: () => crypto.randomUUID(),
    now: () => new Date(2026, 10, 27, 15, 30),
    reportError,
  })
  pages.push(page)
  return { page, factory, surface, chrome, api, editLease, reportError }
}

describe('文字文档编辑器页：通用页面加文字文档的空扩展（M6-P2 S4 spec §5）', () => {
  it('载入、阅读、进入编辑、保存、退出编辑与卸载：工厂收到槽位给的与页面绑定的，没有创建的选项', async () => {
    const h = setup()
    await h.page.load()
    expect(h.page.view().load).toMatchObject({ kind: 'ready', documentId: DOCUMENT_ID, title: '周记', userId: ALICE.user.id })
    expect(h.page.view().mode).toMatchObject({ kind: 'reading', canEdit: true })
    expect(h.page.view().surface).toBe('ready')
    const reading = h.factory.last().input
    expect(Object.keys(reading).sort()).toEqual(FACTORY_INPUT_KEYS)
    expect(reading).toMatchObject({ access: 'read', snapshot: LOADED.snapshot, viewState: undefined, container: h.surface, pageUi: h.chrome })
    expect(h.api.editLease).toHaveBeenCalledExactlyOnceWith(clientFormatOf('doc'))

    // 服务端说“公式待更新”（ACQUIRED）：文字文档进入编辑照样不带重算的选项，保存的状态机也不当作有公式待补存
    await h.page.enterEditing()
    expect(h.editLease.acquire).toHaveBeenCalledOnce()
    expect(h.page.view().mode?.kind).toBe('editing')
    const editing = h.factory.last().input
    expect(Object.keys(editing).sort()).toEqual(FACTORY_INPUT_KEYS)
    expect(editing).toMatchObject({ access: 'edit', snapshot: LOADED.snapshot, container: h.surface, pageUi: h.chrome })
    expect(h.page.view().save).toMatchObject({ status: 'clean', formulasPending: false })

    h.factory.last().edit('改过的')
    await settle()
    await h.page.exitEditing()
    expect(h.api.save).toHaveBeenCalledOnce()
    expect(h.editLease.release).toHaveBeenCalledOnce()
    expect(h.page.view().mode?.kind).toBe('reading')
    expect(h.factory.created).toHaveLength(3)

    h.page.dispose()
    expect(h.factory.last().disposed).toBe(true)
    expect(h.reportError).not.toHaveBeenCalled()
  })

  it('编辑模式的扩展什么也不加：页面视图里只有与类型无关的各项', async () => {
    const h = setup()
    await h.page.load()
    for (const key of Object.keys(h.page.view()))
      expect(BASE_VIEW_KEYS, key).toContain(key)
    await h.page.enterEditing()
    for (const key of Object.keys(h.page.view()))
      expect(BASE_VIEW_KEYS, key).toContain(key)
  })

  it('交给使用方的成员只有页头的插槽，是文字文档的；挂点之外没有别的成员，页面照常把动作转给编辑模式', async () => {
    const h = setup()
    expect(h.page.extension()).toBeUndefined()
    await h.page.load()
    const extension = h.page.extension()
    expect(extension?.chrome).toBe(docChrome)
    expect(Object.keys(extension ?? {}).sort()).toEqual(['blocksActions', 'blocksInput', 'chrome', 'dispose', 'environmentChanged', 'hide'])
    // 环境变了（会话确认之后）照常走：页面不挡，进入编辑转给编辑模式
    await h.page.recheckSession()
    await h.page.enterEditing()
    expect(h.page.view().mode?.kind).toBe('editing')
  })

  it('页面扩展的挂点都不挡、不做事：环境变了、隐藏与卸载都不碰页面交给扩展的一面', () => {
    const host: Parameters<ReturnType<typeof docPageAssembler>>[0] = {
      documentId: DOCUMENT_ID,
      actionGate: vi.fn(),
      writeReady: vi.fn(),
      confirmBeforeWrite: vi.fn(),
      title: vi.fn(),
      pageSession: vi.fn(),
      sessionActive: vi.fn(),
    }
    const { createEditor } = fakeFactory()
    const { extension } = docPageAssembler(createEditor)(host)
    expect(extension.blocksActions()).toBe(false)
    expect(extension.blocksInput()).toBe(false)
    extension.environmentChanged()
    extension.hide()
    extension.dispose()
    for (const member of [host.actionGate, host.writeReady, host.confirmBeforeWrite, host.title, host.pageSession, host.sessionActive])
      expect(member).not.toHaveBeenCalled()
    expect(createEditor).not.toHaveBeenCalled()
  })
})
