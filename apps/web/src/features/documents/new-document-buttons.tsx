import type { CreatableDocumentType } from '@nerve-office/contracts'
import type { ApiError, ErrorDescription } from '../../shared/api/index.ts'
import type { RequestIdLedger } from '../../shared/api/request-ids.ts'
import { CREATABLE_DOCUMENT_TYPES, documentPagePath } from '@nerve-office/contracts'
import { useMutation } from '@tanstack/react-query'
import { FilePlus2 } from 'lucide-react'
import { useRef } from 'react'
import { describeError, isAccessDenied, isUnknownOutcome } from '../../shared/api/index.ts'
import { messages } from '../../shared/i18n/index.ts'
import { newDocumentPagePath } from '../../shared/lib/edit-intent.ts'
import { usePageLocation } from '../../shared/lib/page-location.ts'
import { useRequestIdLedger } from '../../shared/lib/request-id-ledger.ts'
import { connectionUnavailable, useConnectionState } from '../../shared/lib/use-connection-state.ts'
import { useFocusAfterRender } from '../../shared/lib/use-focus-after-render.ts'
import { useOutcomeRefresh } from '../../shared/lib/use-outcome-refresh.ts'
import { Alert, AlertDescription, Button, buttonVariants, Notice } from '../../shared/ui/index.ts'
import { StillRefreshing } from '../../shared/ui/still-refreshing.tsx'
import { createDocument } from './documents-api.ts'
import { useOrganizeRefresh, useOrganizeRefreshChecked } from './organize-refresh.ts'

interface NewDocumentButtonsProps {
  readonly spaceId: string
  /** 建在哪个文件夹里；null 表示空间的根目录（M2-P4） */
  readonly folderId?: string | null
  /**
   * 新建按访问权限被拒绝（403：不能在这里新建了，例如空间刚被归档；404：空间或文件夹看不到了）：页面上显示的权限已经过时，
   * 由页面重新请求、按新的权限重画，并在一条说明里写明原因——这些按钮可能随之消失，原因不能只写在它们下面（M2-P6 复核 S2、S5）。
   * type 是被拒的那一类，说明按它称呼。页头在 features/spaces，这里不反向引用它（会成环），由页面传入
   */
  readonly onDenied?: (type: CreatableDocumentType, error: ApiError) => void
}

/**
 * 失败的说明（按类型）：上一次可能已经建好（服务端认出了用过的 requestId）、结果未知（再点不会重复新建）、其余按错误码。
 * refreshed：这两种情形之后列表刷新好了没有（M2-P6 复核第四批）
 */
function failureOf(type: CreatableDocumentType, error: unknown, ledger: RequestIdLedger, refreshed: boolean): ErrorDescription {
  if (ledger.earlierAttemptDone(error))
    return { message: messages.documents.createdEarlier(type, refreshed) }
  const described = describeError(error)
  const message = isUnknownOutcome(error) ? messages.documents.createOutcomeUnknown(type, described.message, refreshed) : messages.documents.createFailed(type, described.message)
  return { message, requestId: described.requestId }
}

/**
 * 新建（表格 US-M1-04，文字文档 US-M6-01）：能新建的每一类一个按钮，按 CREATABLE_DOCUMENT_TYPES 的顺序（先表格、后文字文档），
 * 共用这一次新建（M6-P2 S7）。类型是这次新建的参数：请求里的 type、按钮与说明里的名称、requestId 记在哪一本账上，都按它。
 * 一次只新建一份：进行中、以及建好之后页面离开之前，所有新建按钮都标为不可用——否则点了"新建表格"、跳转之前又点"新建文字文档"，
 * 会多建一份、两次跳转相争（原来只有一个按钮时"不能再建一份"只挡它自己）。"正在新建…"显示在被点的那一个上；
 * 需要联网的说明、失败与重放的说明各只有一处，说的是最近那一次新建。
 *
 * 原来只有新建表格（US-M1-04，P4 设计 §3.7.4，M2-P2 设计 §3.10）：建在当前位置，建好之后整页打开编辑器页（另一个入口），直接进入编辑（M3-P2）。
 * requestId 按"在这个位置新建这一类"记账（shared/api/request-ids.ts，M2-P6 复核 M1）：结果未知之后再点沿用同一个，服务端只建一份；
 * 之后撞上会话类的拒绝（别的标签页换了令牌）同样沿用；成功、或者与载荷有关的确定拒绝才换新的。在文件夹之间切换时页头不重来，
 * 换了位置就是另一件事、另一个 requestId，结果未知的那个位置回去之后仍沿用它原来的。
 * 两类各记一本（键里带类型，M6-P2 S7）：表格结果未知之后点"新建文字文档"，沿用表格那个 requestId 的话，服务端的幂等摘要带着类型，
 * 会判为 REQUEST_ID_CONFLICT；表格的键与按类型之前逐字相同。
 * 结果未知时列表随即刷新：建好了的话就在列表里。这时的刷新经共用的做法（shared/api/write-outcome.ts，M2-P6 复核第四批）：
 * 最多等 10 秒，刷新失败或者到了时限还没回来，说明里说"列表没能刷新"，按钮也不一直停在"正在新建…"；
 * 超时之后刷新才回来的，说明随后改过来（第五批 G4）。
 * 服务端说这次是重放（replayed，M2-P6 复核第二批 S-1）：结果未知的那一次其实已经建好了。这时不打开它——用户可能早已给它改了名、
 * 很久以后才回来想另建一份，打开的却是改过名的那一份——而是刷新列表、说明"上一次其实已经完成，就是「…」"，给出打开它的链接；
 * 这件事随之了结（成功就换新的 requestId），再点就是新建一份。说明由说明条（Notice）接住焦点，读屏随之读出（第三批 G-b）：
 * 与内容一起插入的 role="status" 部分读屏不播报（M2-P2 复验，features/admin/audit-page.tsx），焦点又留在按钮上；
 * 新建文件夹与复制的重放也是这样说明的。关掉说明之后焦点回到发起这次新建的按钮。
 * 重放之后的刷新最多等到时限（Codex 对抗评审 CX4）：一直不回来时照常给出说明，接着说列表还在刷新。
 *
 * 在文件夹里新建也是一次请求：目标文件夹随请求给出（契约 createDocumentRequestSchema 的 folderId），
 * 服务端在同一个事务里判断它并写进去，不存在"建好了却没能移进来"的中间状态。
 */
export function NewDocumentButtons({ spaceId, folderId = null, onDenied }: NewDocumentButtonsProps) {
  const unavailable = connectionUnavailable(useConnectionState())
  const page = usePageLocation()
  const ledger = useRequestIdLedger()
  const refresh = useOrganizeRefresh()
  const refreshAfterUnknown = useOrganizeRefreshChecked()
  /** 上一次失败之后列表刷新好了没有：说明据此说"已刷新"还是"没能刷新"（第四批）。每次失败都重新记下 */
  const { refreshed, refreshAfterFailure } = useOutcomeRefresh()
  /** 发起最近那一次新建的按钮：关掉重放的说明之后焦点回到它 */
  const lastButtonRef = useRef<HTMLButtonElement>(null)
  const focusAfterRender = useFocusAfterRender()
  const mutation = useMutation({
    // 建在空间根目录时不带 folderId：契约里省略就是根目录，请求与 M2-P4 之前一样。
    // 重放时随即刷新（那一份可能已经改了名、移到了别处：这里与它现在所在的空间都刷新），说明等刷新有了结果或者到了时限再给出
    mutationFn: async (type: CreatableDocumentType) => {
      const document = await ledger.send(`${type}:${spaceId}/${folderId ?? ''}`, async requestId => createDocument({ type, requestId, spaceId, ...(folderId === null ? {} : { folderId }) }))
      return { document, refreshing: document.replayed ? await refresh([spaceId, document.spaceId]) : undefined }
    },
    // 刚建好的文档直接进入编辑（?edit=new，M3-P2 设计 §3.4）：不可能有别人在编辑，不必先阅读
    onSuccess: ({ document }) => {
      if (!document.replayed)
        page.assign(newDocumentPagePath(document.id))
    },
    onError: async (error, type) => {
      if (isAccessDenied(error)) {
        onDenied?.(type, error)
        return
      }
      // 结果未知、或者上一次已经生效：在时限之内刷新列表，看得到它是不是已经建好了
      await refreshAfterFailure(error, async () => refreshAfterUnknown([spaceId]), { also: ledger.earlierAttemptDone })
    },
  })
  // 建好之后页面正在离开：按钮都保持不可用，不能再建一份（重放不离开，按钮照常可用）
  const busy = mutation.isPending || (mutation.isSuccess && !mutation.data.document.replayed)
  /** 最近那一次新建的类型（还没有新建过、或者说明关掉了，是 undefined） */
  const type = mutation.variables
  const replayed = mutation.isSuccess && mutation.data.document.replayed ? mutation.data : undefined

  function create(next: CreatableDocumentType, button: HTMLButtonElement): void {
    if (busy || connectionUnavailable() !== undefined)
      return
    lastButtonRef.current = button
    mutation.mutate(next)
  }

  /** 关掉"上一次其实已经完成"的说明：说明条随之消失，焦点回到发起这次新建的按钮，不落到 body */
  function closeReplayed(): void {
    mutation.reset()
    focusAfterRender(lastButtonRef)
  }

  // 按访问权限被拒绝的原因由页面说明（按钮可能随新的权限消失）
  const failure = type !== undefined && mutation.isError && !isAccessDenied(mutation.error) ? failureOf(type, mutation.error, ledger, refreshed) : undefined
  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap justify-end gap-2">
        {CREATABLE_DOCUMENT_TYPES.map(each => (
          // 进行中用 aria-disabled：按钮变成 disabled 时焦点会丢（审查 B13）；重复点击由 create 挡住
          <Button key={each} aria-disabled={busy || unavailable !== undefined} onClick={event => create(each, event.currentTarget)}>
            <FilePlus2 aria-hidden="true" />
            {busy && each === type ? messages.documents.creating : messages.documents.create(each)}
          </Button>
        ))}
      </div>
      {unavailable !== undefined && <p className="text-sm text-muted-foreground">{unavailable}</p>}
      {replayed !== undefined && type !== undefined && (
        <Notice
          focusKey={replayed}
          onClose={closeReplayed}
          // 编辑器页是另一个入口：普通的链接，整页打开
          action={<a href={documentPagePath(replayed.document.id)} className={buttonVariants({ variant: 'outline', size: 'sm' })}>{messages.documents.openReplayed}</a>}
        >
          {messages.documents.createdReplayed(type, replayed.document.title)}
          <StillRefreshing refresh={replayed.refreshing} sentence />
        </Notice>
      )}
      {failure !== undefined && (
        <Alert variant="destructive">
          <AlertDescription>
            <p>{failure.message}</p>
            {failure.requestId !== undefined && <p>{messages.common.requestId(failure.requestId)}</p>}
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}
