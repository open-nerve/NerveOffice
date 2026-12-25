import { Buffer } from 'node:buffer'
import process from 'node:process'
import { expect, it } from 'vitest'
import { LARGE_DIRECTORIES, largeDirectories, measurementCommand, measurementFailureDetail, recordMeasurementFailure, volumeUsage } from './linux-browser-measurement.ts'

it('保留具体采样阶段、退出码和缺失项线索，但不记录输出正文或任意异常字段', () => {
  const stderr = 'du: cannot access /owned/private-fixture: No such file or directory\n'
  const result = measurementFailureDetail('volume-size', Object.assign(new Error('secret error message'), {
    code: 1,
    stderr,
    stdout: 'secret stdout',
    privateToken: 'secret token',
  }))
  expect(result.stage).toBe('volume-size')
  expect(result.reason).toBe('command-failed')
  expect(result.exitCode).toBe(1)
  expect(result.stderr.bytes).toBe(Buffer.byteLength(stderr))
  expect(result.stderr.sha256).toMatch(/^[a-f0-9]{64}$/)
  expect(result.stderr.mentionsMissingEntry).toBe(true)
  expect(JSON.stringify(result)).not.toMatch(/private-fixture|secret|cannot access/)
})

it('超时、信号及已知解析错误可以区分，不能把采样失败写成容量超限', () => {
  const timed = measurementFailureDetail('container-stats', Object.assign(new Error('hidden'), { code: 'ETIMEDOUT', signal: 'SIGKILL', killed: true }))
  expect(timed).toMatchObject({ stage: 'container-stats', reason: 'command-failed', errorCode: 'ETIMEDOUT', signal: 'SIGKILL', killed: true })
  expect(measurementFailureDetail('volume-size', new Error('linux-du-format')).reason).toBe('linux-du-format')
  expect(measurementFailureDetail('container-size', { name: 'ZodError' }).reason).toBe('output-schema-invalid')
  for (const reason of ['environment-budget', 'time-budget'])
    expect(measurementFailureDetail('budget', new Error(reason)).reason).toBe(reason)
})

it('退出零但有 stderr 仍留下线索，超大或未知字段只保留有界摘要', () => {
  const result = measurementFailureDetail('scratch-size', Object.assign(new Error('linux-measurement-stderr'), {
    stderr: 'Permission denied\n',
    code: 'UNTRUSTED_SECRET',
    signal: 'UNTRUSTED_SIGNAL',
    stdout: 'x'.repeat(100_000),
  }))
  expect(result).toMatchObject({ reason: 'linux-measurement-stderr', errorCode: null, signal: null })
  expect(result.stderr.mentionsPermissionDenied).toBe(true)
  expect(result.stdout).toMatchObject({ bytes: 100_000, hashedBytes: 65536, truncated: true })
  expect(JSON.stringify(result).length).toBeLessThan(1500)
  expect(JSON.stringify(result)).not.toContain('UNTRUSTED')
})

it.each([false, true])('诊断写入失败（%s）也必须停止，本轮不因取证问题继续跑', (writeFails) => {
  const events: string[] = []
  const saved = recordMeasurementFailure('daemon', new Error('linux-daemon-changed'), () => {
    events.push('write')
    if (writeFails)
      throw new Error('disk unavailable')
  }, () => { events.push('stop') })
  expect(saved).toBe(!writeFails)
  expect(events).toEqual(['write', 'stop'])
})

/** 假的 du：照给的标准输出、标准错误与退出码跑一次真的子进程 */
function duScript(stdout: string, stderr = '', exitCode = 0): [string, string[]] {
  return [process.execPath, ['-e', `process.stdout.write(${JSON.stringify(stdout)}); process.stderr.write(${JSON.stringify(stderr)}); process.exitCode=${exitCode}`]]
}
async function fakeDu(...output: Parameters<typeof duScript>): Promise<{ bytes: number[], vanished: number }> {
  return volumeUsage(...duScript(...output))
}
const TOTALS = '3232156\t/owned\n76543\t/database\n'

it('数卷的大小时，浏览器的临时文件刚好被删掉：合计照用，记下有几个', async () => {
  expect(await fakeDu(TOTALS)).toEqual({ bytes: [3232156 * 1024, 76543 * 1024], vanished: 0 })
  const gone = [
    'du: cannot access \'/owned/tmp/playwright_chromiumdev_profile-a1/Default/Cache/f_000001\': No such file or directory',
    'du: cannot read directory \'/owned/tmp/playwright_chromiumdev_profile-a1/Default/Code Cache\': No such file or directory',
  ]
  expect(await fakeDu(TOTALS, `${gone.join('\n')}\n`, 1)).toEqual({ bytes: [3232156 * 1024, 76543 * 1024], vanished: 2 })
})

it('一个大目录正在删时，提示能超过 64 KiB（M6-P4 S1 第二次全套 Chromium 停在这里）：照样认，记下有几个', async () => {
  const gone = Array.from({ length: 900 }, (_, index) => `du: cannot access '/owned/tmp/playwright_chromiumdev_profile-a1/Default/Service Worker/CacheStorage/entry-${index}': No such file or directory`)
  expect(gone.join('\n').length).toBeGreaterThan(64 * 1024)
  expect(await fakeDu(TOTALS, `${gone.join('\n')}\n`, 1)).toEqual({ bytes: [3232156 * 1024, 76543 * 1024], vanished: 900 })
  // 里面混着一句别的，照旧算采样失败
  await expect(fakeDu(TOTALS, `${gone.join('\n')}\ndu: cannot read directory '/owned/tmp/a': Permission denied\n`, 1)).rejects.toThrow()
})

it.each([
  ['没有权限', TOTALS, 'du: cannot read directory \'/owned/tmp/a\': Permission denied\n', 1],
  ['混着别的错', TOTALS, 'du: cannot access \'/owned/tmp/a\': No such file or directory\ndu: fts_read failed: Input/output error\n', 1],
  ['卷本身不在', TOTALS, 'du: cannot access \'/owned\': No such file or directory\n', 1],
  ['不是卷里的路径', TOTALS, 'du: cannot access \'/proc/1/fd/3\': No such file or directory\n', 1],
  ['docker 自己报的', TOTALS, 'Error: No such container: example\n', 1],
  ['别的退出码', TOTALS, 'du: cannot access \'/owned/tmp/a\': No such file or directory\n', 137],
  ['失败却没有说明', TOTALS, '', 1],
  ['退出零却有别的提示', TOTALS, 'WARNING: something\n', 0],
  ['少一行合计', '3232156\t/owned\n', 'du: cannot access \'/owned/tmp/a\': No such file or directory\n', 1],
  ['合计不是数字', 'x\t/owned\n76543\t/database\n', '', 0],
  ['次序不对', '76543\t/database\n3232156\t/owned\n', '', 0],
])('数卷的大小：%s时照旧算采样失败', async (_name, stdout, stderr, exitCode) => {
  await expect(fakeDu(stdout, stderr, exitCode)).rejects.toThrow()
})

it('记下工作卷里的大目录，从大到小；个数有上限，刚被删掉的照样认', async () => {
  const lines = ['524288\t/owned/source/a', '4194304\t/owned', '2097152\t/owned/source', '131072\t/owned/source/带空格 的目录']
  const largest = [
    { path: '/owned', bytes: 4 * 1024 ** 3 },
    { path: '/owned/source', bytes: 2 * 1024 ** 3 },
    { path: '/owned/source/a', bytes: 512 * 1024 ** 2 },
    { path: '/owned/source/带空格 的目录', bytes: 128 * 1024 ** 2 },
  ]
  expect(await largeDirectories(...duScript(`${lines.join('\n')}\n`))).toEqual(largest)
  expect(await largeDirectories(...duScript(`${lines.join('\n')}\n`, 'du: cannot access \'/owned/tmp/a\': No such file or directory\n', 1))).toEqual(largest)
  // 一个大目录也没有时是空的（刚建好卷）
  expect(await largeDirectories(...duScript(''))).toEqual([])
  const many = Array.from({ length: LARGE_DIRECTORIES + 5 }, (_, index) => `${200_000 + index}\t/owned/d${index}`)
  const kept = await largeDirectories(...duScript(many.join('\n')))
  expect(kept).toHaveLength(LARGE_DIRECTORIES)
  expect(kept[0]).toEqual({ path: `/owned/d${LARGE_DIRECTORIES + 4}`, bytes: (200_000 + LARGE_DIRECTORIES + 4) * 1024 })
})

it.each([
  ['不是工作卷里的路径', '524288\t/database/a\n', '', 0],
  ['大小不是数字', 'x\t/owned/a\n', '', 0],
  ['没有权限', '524288\t/owned/a\n', 'du: cannot read directory \'/owned/tmp/a\': Permission denied\n', 1],
  ['别的退出码', '524288\t/owned/a\n', '', 137],
])('记大目录：%s时算失败，由调用方记下原因', async (_name, stdout, stderr, exitCode) => {
  await expect(largeDirectories(...duScript(stdout, stderr, exitCode))).rejects.toThrow()
})

it('真实采样子进程正常退出时仍返回原来的去空白输出', async () => {
  expect(await measurementCommand(process.execPath, ['-e', 'process.stdout.write(" 1234\\n")'])).toBe('1234')
})

it.each([0, 7])('真实采样子进程退出 %i 且有 stderr 时保留可判定元数据', async (exitCode) => {
  const script = `process.stdout.write('secret fixture output'); process.stderr.write('Permission denied: private-fixture'); process.exitCode=${exitCode}`
  await measurementCommand(process.execPath, ['-e', script]).then(() => {
    throw new Error('采样错误被错误接受')
  }, (error: unknown) => {
    const detail = measurementFailureDetail('volume-size', error)
    expect(detail).toMatchObject({
      reason: exitCode === 0 ? 'linux-measurement-stderr' : 'command-failed',
      exitCode,
      stderr: { mentionsPermissionDenied: true },
    })
    expect(detail.stdout.bytes).toBe(21)
    expect(JSON.stringify(detail)).not.toMatch(/secret|private-fixture/)
  })
})
