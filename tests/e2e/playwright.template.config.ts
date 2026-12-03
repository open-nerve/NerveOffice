// 更新表格的模板快照（P4 设计 §3.4）、文字文档的模板快照（M6-P2 设计 §3.5）、只读用例的样本（P3 审查 B13）与文字文档保存重开的
// 回归样本（M6-P2 S9 spec §5.1）：与 E2E 用同一套服务
// 与设置，只跑 tools/ 下的更新脚本，只用 Chromium。SDK 升级或插件档案变更之后各执行一次（package.json 的脚本按文件名只跑其中一个）：
// pnpm --filter @nerve-office/e2e run update:sheet-template、update:doc-template、update:read-only-sample、update:doc-samples
import { defineConfig } from '@playwright/test'
import base from './playwright.config.ts'

export default defineConfig({
  ...base,
  testDir: './tools',
  retries: 0,
  reporter: base.reporter,
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
})
