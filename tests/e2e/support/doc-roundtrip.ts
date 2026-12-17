// 文字文档保存重开的回归样本（M6-P2 S9 spec §5，A02）：M0 v03 的 7 份文字文档样本（spikes/m0/e2e/v03-roundtrip.spec.ts 的清单与先后），
// 另加 P3 的 1 份（M6-P3 S4 spec §5.3：单元格里有文字与格式的表格，种子由编辑器生成，换上占位存在 doc-roundtrip/p3/）。
// - 原件另存在 doc-roundtrip/m0/：E2E 按模块边界引用不到 spikes，单元测试与 spikes/m0/fixtures/doc/ 的原件核对（紧凑的写法逐字节相同；
//   手写的 minimal 原件缩进 4 格，按仓库的 JSON 格式改成了 2 格，只差空白）；
// - 收敛的形态在 doc-roundtrip/converged.json：每份样本经编辑器页打开、进入编辑、保存，直到上传的与打开的逐字节相同。由更新脚本生成，
//   不要手改：SDK 升级或插件档案变更时重新生成（tools/update-doc-samples.spec.ts，pnpm --filter @nerve-office/e2e run update:doc-samples），
//   与原件的差异在单元测试里逐项对照（doc-roundtrip.test.ts 的基线清单）；
// - 文档的 unitId 与图片地址在种子与收敛的形态里都写成占位，建文档时换上文档自己的 unitId 与本次上传的图片：M0 的图片是 /fixtures-assets/
//   下的地址，平台只收平台地址（同 API 的样本测试）。unitId 除了顶层的 id，还在图片的 unitId、subUnitId 与图片资源里（转义的 JSON），一并换。
//   占位与本次的值都只由字母、数字与 /、-、_ 组成，在 JSON 里与转义的 JSON 里写法相同，按原文替换即可
import { readFileSync } from 'node:fs'

/** 7 份样本，与 M0 的 v03 同一份清单、同样的先后 */
export const DOC_ROUNDTRIP_SAMPLES = ['minimal', 'doc-text', 'doc-list', 'doc-hyperlink', 'doc-table', 'doc-drawing', 'doc-all'] as const

export type DocRoundtripSample = (typeof DOC_ROUNDTRIP_SAMPLES)[number]

/**
 * P3 加的样本（M6-P3 S4 spec §5.3）：新建文字文档、插入 2 行 2 列的表格、各格键入中英文、“中文”加粗、“English”设颜色，保存；
 * 换上占位（unitId 只在顶层，没有图片）存在 doc-roundtrip/p3/。只加测试数据，不改档案
 */
export const DOC_ROUNDTRIP_P3_SAMPLES = ['doc-table-text'] as const

/** 回归跑的全部样本：M0 的 7 份在前（先后同 v03），之后是 P3 加的 */
export const DOC_REGRESSION_SAMPLES = [...DOC_ROUNDTRIP_SAMPLES, ...DOC_ROUNDTRIP_P3_SAMPLES] as const

export type DocRegressionSample = (typeof DOC_REGRESSION_SAMPLES)[number]

/** 种子与收敛的形态里的占位 unitId */
export const ROUNDTRIP_UNIT_PLACEHOLDER = '__UNIT_ID__'

export interface RoundtripImage {
  /** M0 样本里的地址 */
  readonly m0: string
  /** 种子与收敛的形态里的占位 */
  readonly placeholder: string
  /** 上传哪张测试图片（support/asset-protocol.ts 的 uploadAsset 的参数：文件名、媒体类型、扩展名）：两张各不相同，换回占位时分得开 */
  readonly upload: readonly [file: string, mime: string, extension: string]
}

/** M0 样本里的两张图片（doc-drawing 与 doc-all 各用这两张） */
export const ROUNDTRIP_IMAGES: readonly RoundtripImage[] = [
  { m0: '/fixtures-assets/blue-120x80.png', placeholder: '__IMAGE_1__', upload: ['rgba-text.png', 'image/png', 'png'] },
  { m0: '/fixtures-assets/orange-64x64.png', placeholder: '__IMAGE_2__', upload: ['orientation.jpg', 'image/jpeg', 'jpg'] },
]

/** 占位换成的本次的值：文档的 unitId，各张图片上传之后的地址（与 ROUNDTRIP_IMAGES 一一对应） */
export interface RoundtripValues {
  readonly unitId: string
  readonly images: readonly string[]
}

/** 原件的原文（与 spikes/m0/fixtures/doc/ 的原件只差空白） */
export function m0Original(name: DocRoundtripSample): string {
  return readFileSync(new URL(`doc-roundtrip/m0/${name}.json`, import.meta.url), 'utf8')
}

/** M0 的样本（另有原件），不是 P3 加的 */
function isM0Sample(name: DocRegressionSample): name is DocRoundtripSample {
  return (DOC_ROUNDTRIP_SAMPLES as readonly string[]).includes(name)
}

/** P3 的样本另存的种子（带占位，仓库的 JSON 格式） */
export function p3Seed(name: (typeof DOC_ROUNDTRIP_P3_SAMPLES)[number]): string {
  return readFileSync(new URL(`doc-roundtrip/p3/${name}.json`, import.meta.url), 'utf8')
}

/**
 * 带占位的种子，写成紧凑的 JSON（编辑器保存的写法）：M0 的由原件换上占位（unitId 的每一处与 M0 的图片地址）；P3 的另存时已带占位
 */
export function seedTemplate(name: DocRegressionSample): string {
  if (!isM0Sample(name))
    return JSON.stringify(JSON.parse(p3Seed(name)))
  const text = JSON.stringify(JSON.parse(m0Original(name)))
  const { id } = JSON.parse(text) as { id: string }
  return ROUNDTRIP_IMAGES.reduce((result, image) => result.replaceAll(image.m0, image.placeholder), text.replaceAll(id, ROUNDTRIP_UNIT_PLACEHOLDER))
}

/** 收敛的形态（带占位，紧凑的 JSON：与编辑器保存的写法相同）。converged.json 里没有这一份时报错（更新脚本没跑完） */
export function convergedTemplate(name: DocRegressionSample): string {
  const converged = JSON.parse(readFileSync(new URL('doc-roundtrip/converged.json', import.meta.url), 'utf8')) as Partial<Record<DocRegressionSample, unknown>>
  const snapshot = converged[name]
  if (snapshot === undefined)
    throw new Error(`收敛的形态里没有 ${name}：执行 pnpm --filter @nerve-office/e2e run update:doc-samples`)
  return JSON.stringify(snapshot)
}

/** 本次的图片与占位一一对应：数目不同就报错，不悄悄地留下占位或少换一张 */
function imagePairs(values: RoundtripValues): (readonly [placeholder: string, value: string])[] {
  if (values.images.length !== ROUNDTRIP_IMAGES.length)
    throw new Error(`本次的图片有 ${values.images.length} 张，样本的图片占位有 ${ROUNDTRIP_IMAGES.length} 个`)
  return ROUNDTRIP_IMAGES.map((image, index) => [image.placeholder, values.images[index] ?? ''] as const)
}

/** 占位换成本次的值 */
export function instantiate(template: string, values: RoundtripValues): string {
  return imagePairs(values).reduce((text, [placeholder, value]) => text.replaceAll(placeholder, value), template.replaceAll(ROUNDTRIP_UNIT_PLACEHOLDER, values.unitId))
}

/** 本次的值换回占位（比较上传的与收敛的形态；把上传的写成下一轮的种子） */
export function withPlaceholders(text: string, values: RoundtripValues): string {
  return imagePairs(values).reduce((result, [placeholder, value]) => result.replaceAll(value, placeholder), text.replaceAll(values.unitId, ROUNDTRIP_UNIT_PLACEHOLDER))
}
