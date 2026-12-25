import { Buffer } from 'node:buffer'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promisify } from 'node:util'

export type MeasurementStage = 'daemon' | 'container-size' | 'scratch-size' | 'volume-size' | 'filesystem' | 'container-stats' | 'sample-log' | 'budget'

const reasons = new Set([
  'linux-measurement-stderr',
  'linux-daemon-changed',
  'linux-container-replaced',
  'linux-du-format',
  'linux-stats-format',
  'linux-measurement-log-budget',
  'container-oom',
  'environment-budget',
  'disk-reserve',
  'time-budget',
  'measurement-invalid',
])
const errorCodes = new Set(['ENOENT', 'EACCES', 'EPERM', 'ETIMEDOUT', 'ENOMEM', 'ENOSPC', 'EPIPE', 'EIO', 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'])
const signals = new Set(['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGKILL', 'SIGABRT', 'SIGSEGV', 'SIGBUS'])
const PREFIX_BYTES = 64 * 1024
/** 采样命令的输出上限 */
const OUTPUT_BYTES = 64 * 1024
/**
 * 数卷的大小时的上限：一个大目录（浏览器的用户目录、几万个文件）正在删，du 对每个已经不在的文件各说一句，几百 KiB 是常事。
 * 两个卷里最多的是依赖的十来万个文件，全说一遍也不到这个数
 */
const VOLUME_OUTPUT_BYTES = 32 * 1024 * 1024
const executeFile = promisify(execFile)

export async function measurementCommand(command: string, args: readonly string[], maxBuffer = OUTPUT_BYTES): Promise<string> {
  const result = await executeFile(command, args, { encoding: 'utf8', timeout: 15_000, killSignal: 'SIGKILL', maxBuffer })
  if (result.stderr.trim())
    throw Object.assign(new Error('linux-measurement-stderr'), { code: 0, stdout: result.stdout, stderr: result.stderr })
  return result.stdout.trim()
}

/** du 走到一半、那个文件或目录刚被删掉时的提示（GNU coreutils）；只认两个卷里面的路径，卷本身不在不算 */
const VANISHED = /^du: cannot (?:access|read directory) '\/(?:owned|database)\/.+': No such file or directory$/

/**
 * 在计量容器里执行 du。用例在跑时，浏览器的临时文件不停地建了又删，du 边走边数，数到刚删掉的就说一声、以 1 退出，合计照样打印，
 * 差的只是那几个已经不在的文件。只认这一种提示，记下有几个；别的提示、别的退出码一律照旧算采样失败
 */
async function diskUsage(command: string, args: readonly string[]): Promise<{ stdout: string, vanished: number }> {
  let vanished = 0
  const stdout = await measurementCommand(command, args, VOLUME_OUTPUT_BYTES).catch((error: unknown) => {
    const { code, killed, stdout, stderr } = error as { code?: unknown, killed?: unknown, stdout?: unknown, stderr?: unknown }
    const lines = typeof stderr === 'string' ? stderr.split('\n').filter(Boolean) : []
    if (code !== 1 || killed === true || typeof stdout !== 'string' || lines.length === 0 || !lines.every(line => VANISHED.test(line)))
      throw error
    vanished = lines.length
    return stdout.trim()
  })
  return { stdout, vanished }
}

/** 两个内部卷各占多少；合计不完整照旧算采样失败 */
export async function volumeUsage(command: string, args: readonly string[]): Promise<{ bytes: [number, number], vanished: number }> {
  const { stdout, vanished } = await diskUsage(command, args)
  const totals = /^(\d+)\t\/owned\n(\d+)\t\/database$/.exec(stdout)
  if (totals === null)
    throw new Error('linux-du-format')
  return { bytes: [Number(totals[1]) * 1024, Number(totals[2]) * 1024], vanished }
}

/** 记大目录时最多记几个 */
export const LARGE_DIRECTORIES = 40

/** 工作卷里的大目录（du 按 --threshold 只列大的），从大到小。用来看涨的是什么，不参与门槛 */
export async function largeDirectories(command: string, args: readonly string[]): Promise<{ path: string, bytes: number }[]> {
  const { stdout } = await diskUsage(command, args)
  return stdout.split('\n').filter(Boolean).map((line) => {
    const [kib, path] = /^(\d+)\t(\/owned(?:\/.+)?)$/.exec(line)?.slice(1) ?? []
    if (path === undefined)
      throw new Error('linux-du-format')
    return { path, bytes: Number(kib) * 1024 }
  }).sort((one, other) => other.bytes - one.bytes).slice(0, LARGE_DIRECTORIES)
}

function streamSummary(value: unknown) {
  const bytes = typeof value === 'string' ? Buffer.byteLength(value) : Buffer.isBuffer(value) ? value.length : 0
  // Limit the temporary encoding allocation too; never serialize raw output.
  const prefix = typeof value === 'string'
    ? Buffer.from(value.slice(0, PREFIX_BYTES)).subarray(0, PREFIX_BYTES)
    : Buffer.isBuffer(value) ? value.subarray(0, PREFIX_BYTES) : Buffer.alloc(0)
  const text = prefix.toString('utf8')
  return {
    bytes,
    hashedBytes: prefix.length,
    sha256: createHash('sha256').update(prefix).digest('hex'),
    truncated: bytes > prefix.length,
    mentionsMissingEntry: /no such file or directory/i.test(text),
    mentionsPermissionDenied: /permission denied/i.test(text),
  }
}

export function measurementFailureDetail(stage: MeasurementStage, error: unknown) {
  const fields = error !== null && typeof error === 'object' ? error as Record<string, unknown> : {}
  const reason = typeof fields.message === 'string' && reasons.has(fields.message)
    ? fields.message
    : fields.name === 'ZodError' ? 'output-schema-invalid' : 'command-failed'
  return {
    stage,
    reason,
    exitCode: typeof fields.code === 'number' && Number.isInteger(fields.code) && fields.code >= 0 && fields.code <= 255 ? fields.code : null,
    errorCode: typeof fields.code === 'string' && errorCodes.has(fields.code) ? fields.code : null,
    signal: typeof fields.signal === 'string' && signals.has(fields.signal) ? fields.signal : null,
    killed: fields.killed === true,
    stdout: streamSummary(fields.stdout),
    stderr: streamSummary(fields.stderr),
  }
}

export function recordMeasurementFailure(stage: MeasurementStage, error: unknown, write: (detail: ReturnType<typeof measurementFailureDetail>) => void, stop: () => void): boolean {
  try {
    write(measurementFailureDetail(stage, error))
    return true
  }
  catch {
    return false
  }
  finally {
    stop()
  }
}
