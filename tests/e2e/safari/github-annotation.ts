// GitHub Actions 的注解：打印在日志里的一行命令，显示在公开的运行页面上（完整日志与产物都要登录才看得到）。
// 真实 Safari 的探测（./probe.ts）用它交代结论，自检（./selftest.ts）用它写出没有通过的项。不引用任何模块（同 ./result-file.ts 的道理）

export type AnnotationLevel = 'notice' | 'warning' | 'error'

/** 注解的正文最长多少个字符：托管的运行器超过 4096 个就直接截掉，看不出少了；自己先截断并写明 */
export const MAX_ANNOTATION_LENGTH = 3_500

/** GitHub 的工作流命令里，正文要转义的字符（% 与换行） */
function escapeData(text: string): string {
  return text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')
}

/** 标题是命令的参数：另要转义分隔参数的冒号与逗号 */
function escapeProperty(text: string): string {
  return escapeData(text).replaceAll(':', '%3A').replaceAll(',', '%2C')
}

/** 一条注解的命令 */
export function annotationLine(level: AnnotationLevel, title: string, text: string): string {
  const shown = text.length <= MAX_ANNOTATION_LENGTH ? text : `${text.slice(0, MAX_ANNOTATION_LENGTH)}…（还有 ${text.length - MAX_ANNOTATION_LENGTH} 个字符，见结果文件）`
  return `::${level} title=${escapeProperty(title)}::${escapeData(shown)}`
}

/** 在不在 GitHub Actions 里：只在那里打印注解（托管 Mac 的探测与自检把 CI 置空，照开发机的方式运行，这个变量还在） */
export function inGithubActions(env: Readonly<Record<string, string | undefined>>): boolean {
  return env.GITHUB_ACTIONS === 'true'
}
