// 用例失败时的诊断附件（M6-P2 S11，独立审查 A 的 M-7）：取证与附件只观察，不能盖住原来的错误。页面卡住时 page.evaluate 没有自己的时限，
// 会一直等到用例超时，原来的断言错误被“超时”取代；附件写不上时抛的错同样会取代它。这里给取证一个时限，附件出错时不管，最后一律原样抛出原来的错误

/** 失败时取证的时限：页面卡住时不等到用例超时 */
export const EVIDENCE_TIMEOUT_MS = 10_000

/** 取不到证据时的记录：超时为 timeout，出错为错误的说明 */
export interface Unavailable {
  readonly unavailable: string
}

/** 取证与时限竞速：取到交回证据，出错交回 { unavailable: 说明 }，到了时限交回 { unavailable: 'timeout' }（迟到的结果与错误都丢掉） */
export async function evidenceWithin<T>(collect: () => Promise<T>, timeoutMs = EVIDENCE_TIMEOUT_MS): Promise<T | Unavailable> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const collecting = Promise.resolve()
    .then(collect)
    .catch((reason: unknown): Unavailable => ({ unavailable: String(reason) }))
  const expired = new Promise<Unavailable>((resolve) => {
    timer = setTimeout(resolve, timeoutMs, { unavailable: 'timeout' })
  })
  try {
    return await Promise.race([collecting, expired])
  }
  finally {
    clearTimeout(timer)
  }
}

/**
 * 附上证据之后原样抛出原来的错误：local 是测试进程里已有的（照样记下），page 是要到页面里取的（有时限，evidenceWithin，结果记在 page 下）；
 * 附件出错时不管——原来的错误更要紧
 */
export async function rethrowWithEvidence(error: unknown, local: Readonly<Record<string, unknown>>, page: () => Promise<unknown>, attach: (body: string) => Promise<void>): Promise<never> {
  try {
    await attach(JSON.stringify({ ...local, page: await evidenceWithin(page) }, null, 2))
  }
  catch {
    // 附件写不上：照样抛出原来的错误
  }
  throw error
}
