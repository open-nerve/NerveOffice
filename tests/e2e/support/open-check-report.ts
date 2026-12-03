// 打开自检失败时页面上看得到的与上报的（M3-P4 设计 §3.11–§3.13，US-M3-15；M6-P2 S9 起文字文档的档案完整性用例也用，A17）：
// 页头下面的说明，与 POST /api/documents/{id}/open-check-failures 的请求体（只有种类、资源名与异常的构造器名，没有内容）
import type { ClientFormat } from '@nerve-office/contracts'
import type { Page, Request } from '@playwright/test'
import { CURRENT_CLIENT } from './client-format.ts'
import { expect } from './fixtures.ts'

/** 这个页面发出的打开自检的上报（POST /api/documents/{id}/open-check-failures） */
export function recordReports(page: Page): Request[] {
  const reports: Request[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/open-check-failures'))
      reports.push(request)
  })
  return reports
}

/** 上报的请求体与服务端的回答 */
export async function reportsOf(requests: readonly Request[]): Promise<{ readonly status: number | undefined, readonly body: unknown }[]> {
  return Promise.all(requests.map(async request => ({ status: (await request.response())?.status(), body: request.postDataJSON() as unknown })))
}

export interface ExpectedFailure {
  readonly kind: string
  readonly resource: string
  readonly error?: string
}

/**
 * 期望的请求体：修订号、打开方式、起因、失败清单与页面的构建与格式（client：默认表格的页面，文字文档用 CURRENT_DOC_CLIENT），此外什么也没有
 * （不带快照、资源的 data、异常的 message）。镜像里的页面的构建另附 +提交号（support/client-format.ts）
 */
export function expectedReport(access: 'read' | 'edit', trigger: string, failures: readonly ExpectedFailure[], revision = 1, client: ClientFormat & { readonly clientBuild: string } = CURRENT_CLIENT): unknown {
  return {
    revision,
    access,
    trigger,
    failures,
    ...client,
    clientBuild: expect.stringMatching(new RegExp(`^${client.clientBuild.replaceAll('.', '\\.')}(?:\\+[\\w.-]+)?$`)),
  }
}

/** 页头下面打开自检失败的说明（提示条） */
export function damagedNotice(page: Page) {
  return page.locator('#editor-chrome').getByRole('alert').filter({ hasText: /已阻止编辑|没有完整载入/ })
}
