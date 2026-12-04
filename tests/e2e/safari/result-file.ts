// 真实 Safari 的驱动脚本（./selftest.ts）与探测（./probe.ts）的结果文件名。不引用任何模块：探测不必为它载入自检的计划与数据库的辅助
/** 结果文件的名字：开始的时刻（UTC），文件名里不用冒号与毫秒 */
export function resultFileName(startedAt: Date): string {
  return `${startedAt.toISOString().replace(/\.\d{3}Z$/, 'Z').replaceAll(':', '-')}.json`
}
