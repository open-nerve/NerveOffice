# UR-054 WebKit：预加载失败的模块一直留在内存缓存里，同一个标签页里之后再也加载不出来

> 状态：上游已有报告，主线已修复，正式版 Safari 还没有；本项目没有提交外部消息｜上游：WebKit（[bug 270357](https://bugs.webkit.org/show_bug.cgi?id=270357)）
> 出处：M6-P3 S9，第二轮分支 CI #126 的 `documents/connection-click.spec.ts:18`（Linux WebKit，flaky）；[实施记录](../v0.1/M6-文字文档/reviews/P3-实施记录.md)“`connection-click.spec.ts:18`：在本机复现，是 WebKit 的缺陷”
> 复现版本：Playwright 1.63.0 自带的 WebKit（r2359，26.6），macOS；没有在真实 Safari 上试过

## 现象

网页用 `<link rel="modulepreload">` 预加载模块（Vite 默认给入口页与每处按需加载都加上）。预加载因网络断开、连接被掐断或服务端返回 503 而失败之后，在同一个标签页里：

- 再要同一地址的模块时，WebKit 直接拿失败的结果用，不再请求；依赖它的脚本整个不跑；
- 换一个网页、刷新都不恢复，只有新开标签页，或者先用 `fetch(地址, { cache: 'reload' })` 取一次才恢复；
- 只有 `import()` 或静态引入、没有预加载时，不会这样。Chromium 没有这个问题。

对平台的影响（去掉预加载之前）：首次访问，或者升级之后第一次打开时，脚本还不在浏览器缓存里。这时网络闪断一下：

- 平台页在后台加载的脚本失败：之后这个标签页里每份文档都打不开，刷新也没用；
- 打开文档或平台页时脚本都失败：恢复之后刷新两次、重新输入地址，仍打不开。

用户看到的是整页空白，没有任何提示。

## 上游

- 2024-03-01 按 Safari 17 报告。
- 原因（修复的 [PR 71726](https://github.com/WebKit/WebKit/pull/71726) 的说明）：预加载失败的条目留在内存缓存里，仍算“已预加载”；`CachedResourceLoader::determineRevalidationPolicy()` 对预加载的条目提前交回“直接用”，走不到后面“出错的要重新加载”的判断。
- 2026-10-10 在主线修好（323305@main），10-22 随 [Safari Technology Preview 255](https://webkit.org/blog/18482/release-notes-for-safari-technology-preview-255/) 发布。
- 正式版：Apple 的发行说明里，Safari 27.2（2026-10-26）、27.3（12-14）与 27.4 beta（12-15）都没有列这一条（2026-12-24 查）。27.3 列了相近的另一条（182908208：同一页里失败过的 `import()` 可以重试），不是同一处。

## 平台的规避

- 构建不产生模块预加载（`apps/web/vite.config.ts` 的 `build.modulePreload: false`，ADR-008；需求方 2026-12-24 决定）。
- 回归：`tests/e2e/specs/foundation/first-load-blip.spec.ts`，经中继真的掐断连接，四个浏览器都跑。去掉预加载之前，三条在 WebKit 上都失败。
- 恢复预加载的条件见 DEF-101。
