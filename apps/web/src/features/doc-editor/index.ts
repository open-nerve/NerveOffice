// 文字文档编辑器页的公开入口（M6-P2 S4 spec §5）：只由编辑器页的入口（entries/editor 的组合处）引用，平台页面的包里没有它
// （eslint.config.ts 的模块边界）。转出的是轻的：文字文档的启动装配（kit），文字文档编辑器在选中文字文档时才引入
export { docEditorPageKit } from './start.ts'
