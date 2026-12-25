# UR-044 文字文档的尺寸控制器错过挂画布时那一次尺寸通知，正文要等容器再变一次尺寸才摆对

状态：本项目已在固定的 `@univerjs/docs-ui@1.0.1` 补丁中修正（ADR-010 的 M6-P2 补充，需求方 2026-12-02 决定）；未发送上游。发现于 M6-P2 S5 之后（2026-12-02，Chromium 与 WebKit 的实测）。

## 现象

文字文档在同一个容器里销毁再新建（本项目阅读与编辑之间的切换一律重建）之后，Chromium 上编辑器已就绪、功能区与大纲都在，正文区域却空白约 1 秒，之后正文才出现。本机三次测得 1.0～1.1 秒；页面越忙越久。WebKit 上通常只有几十毫秒。

第一次打开时本机没有看到空白：就绪之后页头随即变化、容器变了尺寸，补算来得快。若容器挂上画布之后尺寸一直不变，正文会一直空白，直到容器再变一次尺寸（例如用户改窗口大小）。

## 根因

- ui 插件（`SingleUnitUIController._bootstrapWorkbench`，桌面版的 `DesktopUIController` 继承它）在 Ready 之后 300 毫秒调用 `_changeRenderUnit`：`engine.mount(contentElement)` 同步调整一次尺寸、发出引擎的 `onTransformChange$`，随后才把生命周期设为 Rendered。
- docs-ui 插件（`UniverDocsUIPlugin.onRendered` → `_initRenderModules`）在 Rendered 时才登记 `DocResizeRenderController`。它在 `_initResize` 里订阅 `onTransformChange$`，挂画布那一次通知已经发过了。
- 挂画布之前，排版完成与缩放各调了一次 `DocPageLayoutService.calculatePagePosition`。那时引擎的宽是 1，位置按约定设为 -10000（没有画布，正文画在看不见的地方）。
- 之后直到容器下一次变尺寸，不再有人重算。那一次由 engine-render 的 `Engine.mount` 里的 ResizeObserver 经 `requestIdleCallback`（不带超时）调 `resize()` 触发：页面空闲时很快，忙时可以拖很久。Chromium 上重建时页面在建编辑会话，空闲回调约 1.1 秒之后才来。

本项目在测试构建里临时给 `calculatePagePosition` 与 `Engine.resizeBySize` 包上记录，核对了上面的先后：挂画布时引擎同步调整到 1280×594，之后没有任何重算；约 1.1 秒后空闲回调那次调整才由 `_refreshLayoutAndSelection` 算出正文的位置。就绪时排版已完成（1 页，正文尺寸确定），这时手动调一次 `calculatePagePosition()`，位置立即算对。

## 修正与验证

`DocResizeRenderController._initResize` 订阅之后立刻调一次 `_refreshLayoutAndSelection()`：它自带的两道判断不变（已销毁不算，排版还不能画也不算），所以登记得早、引擎还没有尺寸的情况与原来相同，之后的尺寸通知照旧重算。内部编辑器（单元格编辑等）在构造时就返回，不受影响。ES 与 CJS 两份对称修改，补丁与摘要见 `patches/univer-native-focus.json`（docs-ui 1.0.1 的这份补丁另含的各处，见其中的 `reason`）。

- 真实 SDK 的单元测试（`apps/web/src/editor/internal-api/doc-resize-start.test.ts`）：经插件登记渲染模块的那一步取到真实的类，用替身的上下文构造。补丁之前“登记时补算一次”那条失败（0 次），补丁之后 4 条通过。
- 浏览器（`tests/e2e/specs/doc-editor/read-only.spec.ts` 的“进入再退出编辑”）：打开、进入编辑、退出编辑时交互屏障一撤掉，探针问 SDK 自己的 `isViewportReady` 就该为真。补丁之前 Chromium 失败在“进入编辑、交互屏障撤掉时正文已排好”；补丁之后 Chromium、Chrome、WebKit 都通过。

上游修复同一先后（例如控制器开始订阅时补算一次，或者 ui 插件在 Rendered 之后再挂画布）之后，须通过上述单元测试与浏览器用例，再移除本段补丁。

## 相关现象

- 正文的位置算好之后，页面若紧接着改了页头、容器变了尺寸，画布仍要等引擎的空闲回调才跟上容器。本项目在恢复视图状态时，经渲染单元引擎的 `resize()` 让画布现在就跟上容器（`apps/web/src/editor/internal-api/doc-view.ts` 的 `fitContainer`），不改 SDK。向上游报告时可一并提出：`Engine.mount` 的 `requestIdleCallback` 不带超时，页面忙时画布可以长时间不跟随容器。
