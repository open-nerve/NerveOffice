// 测试里让整页停住一段：假时钟（先 vi.useFakeTimers()）一次跳过去，这期间到点的计时器醒来时各跑一次，与真实的停顿相同。
// vi.advanceTimersByTime 不行：它一格一格补跑，等于页面一直在跑。托管 Mac 的虚拟机里，真实 Safari 一停就是 15 秒以上（M6-P6 实施记录 S1）

/** 整页停住 ms 毫秒，再醒来 */
export function stallPage(ms: number): void {
  const { clock } = globalThis.setTimeout as unknown as { readonly clock?: { readonly jump: (ms: number) => void } }
  if (clock === undefined)
    throw new Error('先换上假时钟：vi.useFakeTimers()')
  // 一个计时器都没有排过时 jump 会出错：排一个再撤掉
  clearTimeout(setTimeout(() => {}, 0))
  clock.jump(ms)
}
