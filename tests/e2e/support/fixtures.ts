// 所有用例共用的夹具：从这里引用 test 与 expect，而不是直接从 @playwright/test。
//
// CSP 违规的收集（审查 B1）：浏览器不一定把违规写进控制台（被 try/catch 接住的 new Function 探测，三个浏览器都不写），
// 只看控制台会漏掉。每个文档加载之前挂上 securitypolicyviolation 的监听，经绑定函数报给测试进程（跨整页跳转、多个标签页都不丢），
// 每个用例结束时断言一条违规都没有。另一台设备（anotherDevice）的浏览器上下文同样挂上，违规记进同一个列表（M2-P1 审查 B1）。
// 限制：Worker 里的违规在 Worker 自己的作用域触发，这里收不到（WebKit 也不上报，00 号计划书 §11.3），由阳性对照与产物扫描覆盖。
// 只有一种报告是浏览器的误报，另记一份、不算违规：WebKit 上，上一份文档离开途中才开始加载的图片（csp-violations.ts）。
//
// 页面错误（没接住的异常，Playwright 的 pageerror）同样由夹具收集（M2-P6 第 6 片复核 S6）：原来只有只读的用例断言"没有页面错误"，
// 别的用例里应用抛了没接住的异常照样通过。按浏览器上下文收（weberror：这个上下文里每个页面的都算，跨整页跳转、多个标签页都不丢），
// 另一台设备的上下文同样挂上；每个用例结束时断言一条都没有。浏览器的通知不是应用的错误，照旧排除（support/page-errors.ts：ResizeObserver 的通知、
// WebKit 在整页跳转时取消同源加载的诊断），排除掉的另记一份；排除的写法与接线由 page-errors.test.ts 核对，
// 真正没接住的异常在真实的浏览器里照样报出由 specs/foundation/page-errors.spec.ts 核对。
//
// 自动保存（M3-P4 设计 §3.14）：测试构建里定时的自动保存默认暂停（autosave 选项默认 held，每个文档加载之前经 addInitScript 写
// sessionStorage，另一台设备的上下文同样）：现有的用例按"按保存才上传"的语义成立，立即上传（保存按钮、快捷键、退出编辑、切到后台）照常。
// 要自动保存的用例 test.use({ autosave: 'running' })，或者打开之后经 support/autosave.ts 放开。外部模式（生产镜像）里没有这个控制，
// 自动保存照常运行：那里会跑的用例（没有 @test-build 的）要在自动保存照常运行时也成立（M3-P4 S6 逐条改过），本机用 E2E_AUTOSAVE=running 核对
import type { BrowserContext, Page } from '@playwright/test'
import type { AutosaveMode } from './autosave.ts'
import type { CspViolation, ViolationLog } from './csp-violations.ts'
import process from 'node:process'
import { test as base, expect } from '@playwright/test'
import { applyAutosaveMode, autosaveModeScript } from './autosave.ts'
import { watchContextCloseDiagnostic } from './context-close-diagnostic.ts'
import { createViolationLog, isLeavingImageRequest } from './csp-violations.ts'
import { prepareFirstPages } from './first-navigation.ts'
import { noteFrozenPages } from './frozen-page.ts'
import { isLoginPopupTarget, watchLoginPopupDiagnostic } from './login-popup-diagnostic.ts'
import { watchPageErrors } from './page-errors.ts'
import { profileDirFor } from './persistent-profile.ts'
import { isolateWebkitStorage } from './webkit-storage.ts'

export interface CspViolations {
  /** 到目前为止收到的违规，浏览器的误报除外 */
  readonly list: () => readonly CspViolation[]
  /** 到目前为止按浏览器的误报排除掉的（csp-violations.ts）：排查时看 */
  readonly ignored: () => readonly CspViolation[]
  /** 声明本用例预期有违规（CSP 阳性对照）：用例结束时不再断言为空，由用例自己检查收到的违规 */
  readonly expectViolations: () => void
  /** 本用例另开的浏览器上下文也收集，记进同一个列表（在它打开页面之前调用） */
  readonly watch: (context: BrowserContext) => Promise<void>
}

const REPORT_BINDING = '__nerveReportCspViolation'

/** 在页面里执行（addInitScript）：不能引用外面的变量，绑定函数的名称经参数传入 */
function listenForViolations(binding: string): void {
  document.addEventListener('securitypolicyviolation', (event) => {
    const report = (window as unknown as Record<string, ((violation: unknown) => Promise<void>) | undefined>)[binding]
    void report?.({
      directive: event.effectiveDirective,
      blockedUri: event.blockedURI,
      documentUri: event.documentURI,
      sourceFile: event.sourceFile,
      line: event.lineNumber,
      sample: event.sample,
    })
  })
}

/** 这个浏览器上下文里每个文档加载之前挂上监听，违规与浏览器记下的离开途中的图片（csp-violations.ts）都记到各自的页面名下 */
async function watchCspViolations(context: BrowserContext, log: ViolationLog): Promise<void> {
  context.on('requestfailed', (request) => {
    if (isLeavingImageRequest(request.url(), request.resourceType()))
      log.leavingImage(request.frame().page())
  })
  await context.exposeBinding(REPORT_BINDING, ({ page }, violation: CspViolation) => {
    log.report(page, violation)
  })
  await context.addInitScript(listenForViolations, REPORT_BINDING)
}

/**
 * 一个用例的 CSP 违规的收集：cspViolations 交给用例（watch 挂上各个浏览器上下文），check 在用例结束时断言一条也没有（声明了预期的除外）。
 * cspViolations 夹具与崩溃用例的夹具（support/browser-crash.ts：持久上下文不经这里的 context）共用
 */
export function cspViolationCollector(): { readonly cspViolations: CspViolations, readonly check: () => Promise<void> } {
  const log = createViolationLog()
  let expected = false
  return {
    cspViolations: {
      list: log.violations,
      ignored: log.notices,
      expectViolations: () => {
        expected = true
      },
      watch: async other => watchCspViolations(other, log),
    },
    // 离开途中的图片，违规与没有完成的请求分两路送来，谁先到不一定（相差一两毫秒）：没有违规时当场通过，有时才等另一半
    check: async () => {
      if (!expected)
        await expect.poll(log.violations, '页面里出现了 CSP 违规').toEqual([])
    },
  }
}

export interface PageErrors {
  /** 到目前为止收到的页面错误（"名称: 说明"），浏览器的通知除外 */
  readonly list: () => readonly string[]
  /** 到目前为止按浏览器的通知排除掉的（"名称: 说明（页面的地址）"）：排查时看 */
  readonly ignored: () => readonly string[]
  /** 声明本用例预期有页面错误：用例结束时不再断言为空，由用例自己检查收到的错误 */
  readonly expectErrors: () => void
  /** 本用例另开的浏览器上下文也收集，记进同一个列表（在它打开页面之前调用） */
  readonly watch: (context: BrowserContext) => void
}

/**
 * 一个用例的页面错误的收集：pageErrors 交给用例（watch 挂上各个浏览器上下文），check 在用例结束时断言一条也没有（声明了预期的除外）。
 * pageErrors 夹具与崩溃用例的夹具（support/browser-crash.ts）共用
 */
export function pageErrorCollector(): { readonly pageErrors: PageErrors, readonly check: () => void } {
  const errors: string[] = []
  const notices: string[] = []
  let expected = false
  const report = (error: string) => {
    errors.push(error)
  }
  const ignore = (notice: string) => {
    notices.push(notice)
  }
  return {
    pageErrors: {
      list: () => [...errors],
      ignored: () => [...notices],
      expectErrors: () => {
        expected = true
      },
      watch: other => watchPageErrors(other, report, ignore),
    },
    check: () => {
      if (!expected)
        expect(errors, '页面里出现了没接住的异常（pageerror）').toEqual([])
    },
  }
}

/**
 * 打开时定时的自动保存默认暂停（held）；E2E_AUTOSAVE=running 让默认也照常：本机按生产镜像里的样子（自动保存照常运行）跑容器 E2E 会跑的那些用例
 * （--grep-invert @test-build），三个浏览器都能核对它们与自动保存相容
 */
export function defaultAutosaveMode(): AutosaveMode {
  return process.env.E2E_AUTOSAVE === 'running' ? 'running' : 'held'
}

/** 这个浏览器上下文里每个文档加载之前写好"打开时定时的自动保存是否暂停"（support/autosave.ts）；崩溃用例的持久上下文同样用它 */
export async function chooseAutosave(context: BrowserContext, mode: AutosaveMode): Promise<void> {
  await context.addInitScript(applyAutosaveMode, autosaveModeScript(mode))
}

/**
 * 再开一台"设备"（M3-P5：第三个人在保留期里申请这类要两个以上的人同时在场的用例）：新的浏览器上下文，与 anotherDevice 同样挂上 CSP 违规、
 * 页面错误的收集与自动保存的模式；用例结束时关闭
 */
export type NewDevice = () => Promise<Page>

export const test = base.extend<{ cspViolations: CspViolations, pageErrors: PageErrors, anotherDevice: Page, newDevice: NewDevice, autosave: AutosaveMode, autosaveMode: void, webkitStorage: 'persistent' | 'temporary' }>({
  // WebKit 临时上下文的 OPFS 根会报 UnknownError，不能代表正常浏览资料目录，更不能证明镜像为空。
  // 常规故事使用每例独占的持久目录；存储不可读故事明确选择 temporary，保留保守失败边界。
  webkitStorage: ['persistent', { option: true }],
  context: async ({ context, playwright, browserName, webkitStorage }, provide, testInfo) => {
    if (browserName !== 'webkit' || webkitStorage === 'temporary') {
      // 默认 context 在 provide 返回之后才由底层夹具关闭；观察器自行随关闭完成释放，不能在这里提前 stop。
      watchContextCloseDiagnostic(context, testInfo)
      prepareFirstPages(context, testInfo)
      await provide(context)
      return
    }
    const { baseURL, ignoreHTTPSErrors, locale, timezoneId } = testInfo.project.use
    const profile = profileDirFor(testInfo, 'standard-webkit')
    const persistent = await playwright.webkit.launchPersistentContext(profile, { baseURL, ignoreHTTPSErrors, locale, timezoneId })
    await isolateWebkitStorage(persistent, profile, testInfo)
    prepareFirstPages(persistent, testInfo)
    const diagnostic = isLoginPopupTarget({ file: testInfo.file, title: testInfo.title, project: testInfo.project.name }, process.env.E2E_LOGIN_POPUP_DIAGNOSTIC)
      ? watchLoginPopupDiagnostic(persistent, testInfo)
      : undefined
    try {
      await provide(persistent)
    }
    finally {
      diagnostic?.stop()
      await noteFrozenPages(persistent, profile, testInfo)
      try {
        await persistent.close()
      }
      finally {
        await diagnostic?.attach()
      }
    }
  },
  /** 打开时定时的自动保存暂停（held，默认）还是照常（running），见 defaultAutosaveMode */
  autosave: [defaultAutosaveMode(), { option: true }],
  autosaveMode: [async ({ context, autosave }, use) => {
    await chooseAutosave(context, autosave)
    await use()
  }, { auto: true }],
  /**
   * 另一台设备（M2-P1）：新的浏览器上下文（经 newDevice 建），Cookie 与本用例的页面不共用；沿用配置里的基础地址、证书与语言设置。
   * 用来验证"其他地方的登录被退出"等跨会话的行为；用例结束时关闭。
   * 同样收集 CSP 违规（审查 B1）。trace 与失败时的截图不用另做：测试运行器对用例里新建的每个上下文都开 trace，
   * 关闭上下文时给它的页面截图（Playwright 的 ArtifactsRecorder），按配置的 retain-on-failure、only-on-failure 保留
   */
  anotherDevice: async ({ newDevice }, provide) => {
    await provide(await newDevice())
  },
  /** 再开一台设备（见 NewDevice）：每次调用一个新的浏览器上下文，用例结束时一起关闭 */
  newDevice: async ({ browser, browserName, playwright, webkitStorage, cspViolations, pageErrors, autosave }, provide, testInfo) => {
    const { baseURL, ignoreHTTPSErrors, locale, timezoneId } = testInfo.project.use
    const devices: { readonly context: BrowserContext, readonly profile: string | undefined }[] = []
    await provide(async () => {
      const options = { baseURL, ignoreHTTPSErrors, locale, timezoneId }
      const profile = browserName === 'webkit' && webkitStorage === 'persistent' ? profileDirFor(testInfo, `device-${devices.length}`) : undefined
      const context = profile !== undefined
        ? await playwright.webkit.launchPersistentContext(profile, options)
        : await browser.newContext(options)
      if (profile !== undefined)
        await isolateWebkitStorage(context, profile, testInfo)
      prepareFirstPages(context, testInfo)
      devices.push({ context, profile })
      await cspViolations.watch(context)
      pageErrors.watch(context)
      await chooseAutosave(context, autosave)
      return context.newPage()
    })
    for (const { context, profile } of devices) {
      if (profile !== undefined)
        await noteFrozenPages(context, profile, testInfo)
      await context.close()
    }
  },
  pageErrors: [async ({ context }, use) => {
    const collector = pageErrorCollector()
    collector.pageErrors.watch(context)
    await use(collector.pageErrors)
    collector.check()
  }, { auto: true }],
  cspViolations: [async ({ context }, use) => {
    const collector = cspViolationCollector()
    await collector.cspViolations.watch(context)
    await use(collector.cspViolations)
    await collector.check()
  }, { auto: true }],
})

export { expect }
