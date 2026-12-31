// 读编辑器的探针（测试构建里的 window.__nerveEditorProbe、window.__nerveDocProbe）。编辑器重建的时候没有探针（进出编辑、“有更新，点击刷新”）：
// 先看有没有、再另外读一次，恰好在两步之间重建时，读到的是空的——解析出错，或者“没有某一项”的断言照样通过。所以看与读放在同一步，
// 没有就等新的编辑器就绪（M6-P6：线上 Edge 与托管 Mac 的 WebKit 各碰上一次）
import { expect, test } from './fixtures.ts'

/**
 * specs 里没有标签 @test-build 的用例，在生产镜像上也会跑，那里没有探针。容器那一段在线上跑半小时才轮到，漏了标签很晚才知道（M6-P6：线上 #138），
 * 所以在哪里跑都当场报
 */
function requireTestBuildTag(): void {
  const { file, tags } = test.info()
  if (/[\\/]specs[\\/]/.test(file) && !tags.includes('@test-build'))
    throw new Error('用到探针的用例要打上标签 @test-build：生产镜像里没有探针，容器 E2E 按这个标签排除')
}

/** 反复读到有值为止：read 在页面里看不到探针时交回 undefined；一直没有时以 missing 失败 */
export async function readProbe<T>(read: () => Promise<T | undefined>, missing: string): Promise<T> {
  requireTestBuildTag()
  let value: T | undefined
  await expect.poll(async () => {
    value = await read()
    return value !== undefined
  }, { message: missing }).toBe(true)
  return value as T
}
