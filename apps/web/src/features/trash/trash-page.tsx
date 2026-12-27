import type { SpaceView, TrashEntry, TrashListResponse } from '@nerve-office/contracts'
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query'
import type { RefObject } from 'react'
import type { BackgroundRefresh } from '../../shared/api/write-outcome.ts'
import type { PendingConfirmation } from '../confirmation/index.ts'
import { TRASH_RETENTION_DAYS } from '@nerve-office/contracts'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { describeError, isAccessDenied, isMissingResource, isUnknownOutcome } from '../../shared/api/index.ts'
import { refreshAfterSuccess, refreshIfUnknown, refreshWithin } from '../../shared/api/write-outcome.ts'
import { messages } from '../../shared/i18n/index.ts'
import { trashMessages } from '../../shared/i18n/zh-cn/trash.ts'
import { formatDateTime } from '../../shared/lib/format.ts'
import { updatePagedItems } from '../../shared/lib/paged-cache.ts'
import { refreshQueries } from '../../shared/lib/refresh-queries.ts'
import { spacePath } from '../../shared/lib/space-paths.ts'
import { useDocumentTitle } from '../../shared/lib/use-document-title.ts'
import { useFirstLoadRetry } from '../../shared/lib/use-first-load-retry.ts'
import { useFocusRescue } from '../../shared/lib/use-focus-rescue.ts'
import { Alert, AlertDescription, Badge, Button, buttonVariants, Notice, PersonName, RetryButton, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../shared/ui/index.ts'
import { DetailRefreshProblem, RefreshProblem } from '../../shared/ui/refresh-problem.tsx'
import { StillRefreshing } from '../../shared/ui/still-refreshing.tsx'
import { ConfirmDialog } from '../confirmation/index.ts'
import { spaceDocumentsQueryKey, spaceFoldersQueryKey } from '../documents/index.ts'
import { SpaceNotFound, spaceQueryOptions, SPACES_QUERY_KEY, useForgetMissingSpace } from '../spaces/index.ts'
import { purgeTrashEntry, restoreTrashEntry, spaceTrashQueryKey, spaceTrashQueryOptions } from './trash-api.ts'

const text = trashMessages

function spaceName(space: SpaceView): string {
  return space.type === 'personal' ? messages.documents.title : space.name
}

/** 被删的那一个对象当时在哪里（子孙跟着父辈，不单独记）：原位置不在时说明恢复会回到空间的根目录 */
function originOf(entry: TrashEntry): string {
  if (!entry.origin.available)
    return text.originGone
  return entry.origin.parentName === null ? text.originRoot : text.originIn(entry.origin.parentName)
}

interface EntryRowProps {
  readonly entry: TrashEntry
  readonly onRestore: () => void
  readonly onPurge: () => void
  readonly restoring: boolean
}

/** 单独删除的一份文档写它是哪一类（M6-P5），文件夹写“文件夹” */
function kindOf(entry: TrashEntry): string {
  return entry.documentType === null ? text.kindName(entry.kind) : messages.documents.typeName(entry.documentType)
}

/** 回收站里的一个删除单元：种类与名称、谁在什么时候删的、原位置、到期时间、里面有多少份文档，以及我能做的操作 */
function EntryRow({ entry, onRestore, onPurge, restoring }: EntryRowProps) {
  return (
    // tabIndex -1：只能由程序聚焦（加载更多之后焦点移到第一条新行），Tab 键不经过整行
    <TableRow aria-busy={restoring} tabIndex={-1} className="outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
      <TableCell>
        <div className="flex flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{kindOf(entry)}</Badge>
            <span className="font-medium">{entry.title}</span>
          </span>
          {/* 一份文档的单元就是 1 份，文件夹的单元是整棵子树里的份数（P4-S3 spec §6） */}
          <span className="text-xs text-muted-foreground">{text.documentCount(entry.documentCount)}</span>
        </div>
      </TableCell>
      {/* 删除者与时间分两行：删除者的显示名可能是从右到左的文字，与时间拼在一行会被打乱（M2-P6 复核 M2） */}
      <TableCell className="text-sm">
        <div className="flex flex-col gap-0.5">
          {entry.deletedBy === null ? <span>{text.unknownUser}</span> : <PersonName person={entry.deletedBy} />}
          <time dateTime={entry.deletedAt} className="text-xs text-muted-foreground">{formatDateTime(entry.deletedAt)}</time>
        </div>
      </TableCell>
      <TableCell className="text-sm">{originOf(entry)}</TableCell>
      <TableCell className="text-sm">
        <time dateTime={entry.expiresAt}>{formatDateTime(entry.expiresAt)}</time>
      </TableCell>
      <TableCell>
        <div className="flex flex-wrap gap-2">
          {entry.permissions.canRestore && (
            <Button variant="outline" size="sm" aria-disabled={restoring} aria-label={`${text.restore} ${entry.title}`} onClick={onRestore}>
              {restoring ? text.restoring : text.restore}
            </Button>
          )}
          {entry.permissions.canPurge && (
            <Button variant="ghost" size="sm" aria-label={`${text.purge} ${entry.title}`} onClick={onPurge}>{text.purge}</Button>
          )}
        </div>
      </TableCell>
    </TableRow>
  )
}

/** 表格上方的说明：每次一条新的对象（换了一条就再接一次焦点） */
interface TrashNotice {
  readonly message: string
  readonly problem?: boolean
  /** 成功之后的刷新到了时限还在后台（Codex 对抗评审 CX4）：说明接着说列表还在刷新，有了结果之后不再说 */
  readonly refreshing?: BackgroundRefresh
}

type TrashQuery = UseInfiniteQueryResult<InfiniteData<TrashListResponse>>

/**
 * 回收站的列表本体：加载中、加载失败、空列表，以及每一条的恢复与永久删除。
 * headingRef 是页面标题（h1）：确认的弹窗关掉之后，打开它的那一行已经不在，焦点交给标题。
 * 这里不再另起一个同名的 sr-only 标题——读屏按标题导航会把同一句读两遍（M2-P4 审查建议 8）
 *
 * 没能完成时（M2-P6 复核 S1、S2）：
 * - 按访问权限被拒绝（403：空间刚被归档；404：这一条已经不在了，或者整个空间看不到了）：回收站、空间的页头与内容一起重新请求，
 *   "恢复"随新的权限消失；说明接住焦点（403 用服务端说的原因）。404 的说明等回收站刷新有了结果（或者到了时限）再给出，
 *   "列表已刷新"还是"没能刷新"按刷新的结果说（第五批 G3，永久删除得到 404 也一样）；空间看不到了时页面随之换成"空间不存在"；
 * - 结果未知：同样刷新，说明它可能已经恢复了。这时的刷新经共用的做法（shared/api/write-outcome.ts，第四批）：最多等 10 秒，
 *   刷新失败或者到了时限还没回来，说明里说"列表没能刷新"，"恢复"也不一直停在"正在恢复…"。
 * 做完了（恢复、永久删除）：那一行按确定的写入结果先从列表里去掉，再刷新；刷新同样最多等 10 秒（Codex 对抗评审 CX4），一直不回来时
 * 照常结束（说明写出、焦点交还），说明接着说列表还在刷新。留着之前的列表、刷新却失败了时列表上方明说、给出重试（CX5）。
 * 第一页就没取到时按"重试"：重试期间说明与按钮留着（不可用、说正在重试）；取到之后焦点交给页面的标题，不落到 body
 * （规范 §2.4，shared/lib/use-first-load-retry.ts）
 */
function TrashList({ space, query, headingRef }: { readonly space: SpaceView, readonly query: TrashQuery, readonly headingRef: RefObject<HTMLHeadingElement | null> }) {
  const queryClient = useQueryClient()
  const entries = query.data?.pages.flatMap(page => page.items) ?? []
  const firstLoad = useFirstLoadRetry(query, headingRef)
  const [notice, setNotice] = useState<TrashNotice>()
  const [confirming, setConfirming] = useState<PendingConfirmation>()
  // 加载更多时已有的条数：新的一页到了之后，焦点移到第一条新行。按钮在最后一页之后随之消失，焦点不能留在它身上（M1 审查 B13 的做法，P13）
  const bodyRef = useRef<HTMLTableSectionElement>(null)
  const focusFromRef = useRef<number>(undefined)
  useEffect(() => {
    const from = focusFromRef.current
    if (from === undefined || entries.length <= from)
      return
    focusFromRef.current = undefined
    bodyRef.current?.rows.item(from)?.focus()
  }, [entries.length])

  /** 恢复与永久删除会改变的内容：回收站、各层的文件夹与文档 */
  const contentKeys = [spaceTrashQueryKey(space.id), spaceFoldersQueryKey(space.id), spaceDocumentsQueryKey(space.id)]

  /**
   * 恢复与永久删除都会改变空间里的内容：做完之后回收站、各层的文件夹与文档一起重新请求，最多等到时限（Codex 对抗评审 CX4）。
   * 兑现为到了时限还在后台的刷新（说明里说列表还在刷新），已经有了结果时为 undefined；刷新失败不算这个操作失败，列表自己说明没能刷新（CX5）
   */
  async function refreshAfterChange(): Promise<BackgroundRefresh | undefined> {
    return refreshAfterSuccess(async () => refreshQueries(queryClient, contentKeys))
  }

  /** 按确定的写入结果先从列表里去掉这一条（恢复了、永久删除了，CX4）：刷新一直不回来时那一行也已经不在 */
  function dropEntry(entry: TrashEntry): void {
    updatePagedItems<TrashEntry>(queryClient, spaceTrashQueryKey(space.id), item => (item.id === entry.id ? undefined : item))
  }

  /** 结果未知之后的刷新（恢复与确认的弹窗）：刷新失败时拒绝，据此说明页面没能刷新（M2-P6 复核第三批 G-a、第四批） */
  async function refreshAfterUnknown(): Promise<void> {
    await refreshQueries(queryClient, contentKeys)
  }

  /**
   * 被拒绝之后（404：这一条已经不在回收站里了；403：空间刚被归档）：同样的内容在时限之内重新请求，兑现为刷新好了没有，
   * 404 的说明据此说"列表已刷新"还是"没能刷新"（M2-P6 复核第五批 G3：原来不看刷新的结果，刷新失败、那一行还在时也说"列表已刷新"）。
   * withSpace：页头（权限、归档）与导航也一起（不计入、不等）。403 原来不限时地等它（Codex 对抗评审 CX4 一并核对），现在同样最多等到时限
   */
  async function refreshAfterDenied(withSpace: boolean): Promise<boolean> {
    if (withSpace)
      void refreshQueries(queryClient, [SPACES_QUERY_KEY], { throwOnError: false })
    return refreshWithin(refreshAfterUnknown)
  }

  const restore = useMutation({
    mutationFn: async (entry: TrashEntry) => ({ entry, result: await restoreTrashEntry(entry.id) }),
    onSuccess: async ({ entry, result }) => {
      dropEntry(entry)
      const refreshing = await refreshAfterChange()
      // 原来的位置已经不在（被永久删除、自己也在回收站里、跨空间移动过）：明确告诉用户它回到了空间的根目录
      setNotice({ message: result.movedToRoot ? text.restoredToRoot(entry.title) : text.restored(entry.title), refreshing })
    },
    onError: async (error, entry) => {
      // 别人已经恢复或永久删除了它（404）：说明一句，不留下一条点不动的行。整个空间看不到了时回收站同样得到 404，
      // 页面随之换成"空间不存在"，这条说明也就不显示了
      if (isMissingResource(error)) {
        setNotice({ message: text.gone(await refreshAfterDenied(true)) })
        return
      }
      // 空间刚被归档（403）：用服务端说的原因
      if (isAccessDenied(error)) {
        await refreshAfterDenied(true)
        setNotice({ message: text.denied(entry.title, describeError(error).message), problem: true })
        return
      }
      const refreshed = await refreshIfUnknown(error, refreshAfterUnknown)
      if (isUnknownOutcome(error))
        setNotice({ message: text.restoreOutcomeUnknown(entry.title, describeError(error).message, refreshed), problem: true })
    },
  })

  /**
   * 永久删除要先确认。做完之后的说明交给确认的弹窗，等它关掉、页面不再被标为 aria-hidden、焦点交还之后才出现（M2-P5 复验 S1）：
   * 说明条随即接住焦点，读屏读得到。原来在 run 里就写：说明条出现时页面还在 aria-hidden 之下，弹窗随后交还焦点（那一行已经不在，
   * 交给标题），焦点最后停在标题上，说明条没人读
   */
  function confirmPurge(entry: TrashEntry): void {
    setConfirming({
      title: text.confirmPurge(entry.title),
      description: text.purgeDescription,
      confirmLabel: text.purge,
      destructive: true,
      run: async () => {
        try {
          await purgeTrashEntry(entry.id)
        }
        catch (error) {
          if (!isMissingResource(error)) {
            // 被拒绝（403）：列表与页头按新的权限刷新（最多等到时限），弹窗留着说明原因（关掉之后"永久删除"可能已经不在了）。
            // 结果未知由确认的弹窗按 refresh 刷新、说明可能已经删除（M2-P6 复核第二批 G-2）
            if (isAccessDenied(error))
              await refreshAfterDenied(true)
            throw error
          }
          // 别人已经恢复或永久删除了它：目的已经达到，按"已经不在回收站里"说明，不当成失败；"列表已刷新"还是"没能刷新"
          // 看刷新的结果（第五批 G3）
          const refreshed = await refreshAfterDenied(false)
          return () => setNotice({ message: text.gone(refreshed) })
        }
        // 按确定的写入结果先去掉这一行，再刷新（最多等到时限，CX4）：刷新一直不回来时弹窗照常关掉，说明接着说列表还在刷新
        dropEntry(entry)
        const refreshing = await refreshAfterChange()
        return () => setNotice({ message: text.purged(entry.title), refreshing })
      },
      refresh: refreshAfterUnknown,
      // 确认之后这一行就没了，打开弹窗的按钮随之消失：焦点先交给页面的标题，随后出现的说明条再接住
      returnFocus: () => headingRef.current?.focus(),
    })
  }

  function loadMore(): void {
    if (query.isFetchingNextPage)
      return
    focusFromRef.current = entries.length
    void query.fetchNextPage().then((result) => {
      // 失败时焦点留在按钮上，错误提示由 role="alert" 读出
      if (result.isError)
        focusFromRef.current = undefined
    })
  }

  if (firstLoad.failed) {
    // 重试期间说明与按钮留着（不可用、说正在重试），上一次的原因不再给（请求缓存已经清掉了它）
    return (
      <Alert variant="destructive" onFocus={firstLoad.focus.onFocus} onBlur={firstLoad.focus.onBlur}>
        <AlertDescription>
          <p>{text.loadFailed}</p>
          {!firstLoad.retrying && <p>{describeError(query.error).message}</p>}
          <RetryButton retrying={firstLoad.retrying} onRetry={() => void query.refetch()} className="mt-2" />
        </AlertDescription>
      </Alert>
    )
  }
  if (query.data === undefined) {
    return (
      <div role="status" aria-label={text.loading}>
        <Skeleton className="h-24 w-full" />
      </div>
    )
  }

  return (
    <>
      {notice !== undefined && (
        <Notice focusKey={notice} variant={notice.problem === true ? 'destructive' : 'default'}>
          {notice.message}
          <StillRefreshing refresh={notice.refreshing} />
        </Notice>
      )}
      {restore.isError && !isAccessDenied(restore.error) && !isUnknownOutcome(restore.error) && (
        <Alert variant="destructive">
          <AlertDescription>{describeError(restore.error).message}</AlertDescription>
        </Alert>
      )}
      {/* 留着之前的列表、刷新却失败了（Codex 对抗评审 CX5）：明说没能刷新、给出重试，之前的列表照常显示 */}
      <RefreshProblem query={query} list={text.title} />
      {entries.length === 0
        ? <p className="rounded-lg border border-dashed p-8 text-center text-muted-foreground">{text.empty}</p>
        : (
            <Table aria-label={text.listLabel}>
              <TableHeader>
                <TableRow>
                  <TableHead>{text.columns.name}</TableHead>
                  <TableHead>{text.columns.deletedBy}</TableHead>
                  <TableHead>{text.columns.origin}</TableHead>
                  <TableHead>{text.columns.expiresAt}</TableHead>
                  <TableHead>{text.columns.actions}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody ref={bodyRef}>
                {entries.map(entry => (
                  <EntryRow
                    key={entry.id}
                    entry={entry}
                    restoring={restore.isPending && restore.variables?.id === entry.id}
                    onRestore={() => !restore.isPending && restore.mutate(entry)}
                    onPurge={() => confirmPurge(entry)}
                  />
                ))}
              </TableBody>
            </Table>
          )}
      {query.isFetchNextPageError && (
        <Alert variant="destructive">
          <AlertDescription>{describeError(query.error).message}</AlertDescription>
        </Alert>
      )}
      {query.hasNextPage && (
        // 加载中用 aria-disabled：按钮变成 disabled 时浏览器把焦点丢到 body（审查 B13）；重复点击由 loadMore 挡住
        <Button variant="outline" className="self-center" aria-disabled={query.isFetchingNextPage} onClick={loadMore}>
          {query.isFetchingNextPage ? messages.common.loadingMore : messages.common.loadMore}
        </Button>
      )}
      <ConfirmDialog pending={confirming} onClose={() => setConfirming(undefined)} />
    </>
  )
}

/** 空间看不到了（404，与不存在一致）：说明"空间不存在"，重试也不会好 */
function notRetryable(error: unknown): boolean {
  return !isMissingResource(error)
}

/**
 * 回收站页的内容：空间（页头的名称）与回收站的列表。先看错误、再看数据（ADR-008 的请求缓存约定）：两者任何一个得到 404，
 * 这个空间就看不到了，按"空间不存在"显示，不留着旧的行（M2-P6 复核 S2 的 P4）。两个请求谁先回来都一样：回收站先得到 404 时
 * 不等页头的请求（它可能还在路上，也可能拿着看不到之前的旧结果回来），直接说空间不存在（第二批 S-2 的 T1）。
 * 页头的请求别的失败（网络、5xx）而手里有之前的：留着它，页头下面说明空间信息没能刷新、可以重试（DEF-040）。
 * 有焦点的按钮、行随刷新或新的权限消失时，焦点交给页面的标题（M2-P6 复核 S3）。
 * 页头第一次就没取到时按"重试"：重试期间说明与按钮留着（不可用、说正在重试）；取到之后焦点交给页面的标题，不落到 body
 * （规范 §2.4，shared/lib/use-first-load-retry.ts）；得到 404 时由"空间不存在"接住焦点
 */
function TrashContent({ spaceId }: { readonly spaceId: string }) {
  const space = useQuery(spaceQueryOptions(spaceId))
  const trash = useInfiniteQuery(spaceTrashQueryOptions(spaceId))
  const missing = isMissingResource(space.error) || isMissingResource(trash.error)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const rescueFocus = useFocusRescue(titleRef)
  const firstLoad = useFirstLoadRetry(space, titleRef, { retryable: notRetryable })
  useForgetMissingSpace(spaceId, missing)
  let title: string | undefined
  if (space.data !== undefined && !missing)
    title = text.heading(spaceName(space.data))
  else if (firstLoad.failed && !missing)
    title = text.loadFailed
  useDocumentTitle(title)
  if (missing)
    return <SpaceNotFound />
  if (firstLoad.failed) {
    // 重试期间说明与按钮留着（不可用、说正在重试），上一次的原因不再给（请求缓存已经清掉了它）
    return (
      <section className="flex flex-col gap-4" aria-labelledby="trash-title">
        <h1 id="trash-title" className="text-xl font-semibold">{text.loadFailed}</h1>
        <Alert variant="destructive" onFocus={firstLoad.focus.onFocus} onBlur={firstLoad.focus.onBlur}>
          <AlertDescription>
            {!firstLoad.retrying && <p>{describeError(space.error).message}</p>}
            <RetryButton retrying={firstLoad.retrying} onRetry={() => void space.refetch()} className={firstLoad.retrying ? undefined : 'mt-2'} />
          </AlertDescription>
        </Alert>
      </section>
    )
  }
  if (space.data === undefined) {
    return (
      <div role="status" aria-label={text.loading}>
        <Skeleton className="h-24 w-full" />
      </div>
    )
  }
  return (
    <section ref={rescueFocus} className="flex flex-col gap-4" aria-labelledby="trash-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        {/* tabIndex -1：只能由程序聚焦（确认的弹窗关掉之后，打开它的那一行已经不在），Tab 键不经过它 */}
        <h1 ref={titleRef} id="trash-title" tabIndex={-1} className="truncate text-xl font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50">{text.heading(spaceName(space.data))}</h1>
        <Link to={spacePath(spaceId)} className={buttonVariants({ variant: 'outline' })}>{text.backToSpace}</Link>
      </div>
      {/* 留着之前的页头（空间的名称）、重新请求却失败了（DEF-040）：与空间页的页头同一个说明；重试成功之后焦点交给标题 */}
      <DetailRefreshProblem query={space} detail={messages.spaces.detailName} fallbackFocus={titleRef} />
      <Alert>
        <AlertDescription>
          <p>{text.retention(TRASH_RETENTION_DAYS)}</p>
          <p>{text.readOnly}</p>
        </AlertDescription>
      </Alert>
      <TrashList space={space.data} query={trash} headingRef={titleRef} />
    </section>
  )
}

/**
 * 一个空间的回收站（M2-P4 设计 §3.7，规则细则见 specs/P4-S3-回收站的规则.md）：按空间列出删除单元，能恢复、能永久删除。
 * 按需加载：带着确认的弹窗（Radix Dialog），不进平台页面的首屏包（ADR-008）。
 * 看得到空间内容的人都看得到这个列表，能不能动它由每一条的 permissions 决定，界面不自己算。
 */
export function TrashPage() {
  const { spaceId = '' } = useParams()
  return <TrashContent key={spaceId} spaceId={spaceId} />
}
