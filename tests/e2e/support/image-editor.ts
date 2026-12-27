import type { Page, Response } from '@playwright/test'
import type { ImageInputFormula } from './image-snapshot-urls.ts'
import sharp from 'sharp'
import { saveAssetSnapshot, uploadAsset } from './asset-protocol.ts'
import { formulaSampleFor } from './capture-samples.ts'
import { createUser } from './database.ts'
import { probeSnapshot, setCellValue } from './editor-probe.ts'
import { expect } from './fixtures.ts'
import { placeholderPixels } from './image-placeholder.ts'
import { imageSample } from './image-sample.ts'
import { imageSnapshotForUrlCheck } from './image-snapshot-urls.ts'
import { loginThroughApi } from './session.ts'
import { createSheetThroughApi, saveAndWait, savedContent, sheetCanvas } from './sheet.ts'

export async function prepareImageDocument(page: Page, options: { secondAnchor?: '0' | '1', includeFormulas?: boolean, portrait?: boolean } = {}) {
  const owner = await createUser('sdk-images')
  await loginThroughApi(page, owner)
  const asset = options.portrait ? await uploadAsset(page, 'orientation.jpg', 'image/jpeg', 'jpg') : await uploadAsset(page)
  const documentId = await createSheetThroughApi(page, '图片实例浏览器复核')
  const unitId = (await savedContent(page, documentId)).snapshot.id
  let snapshot = imageSample(unitId, asset.url, options.secondAnchor)
  if (options.includeFormulas) {
    const images = JSON.parse(snapshot) as { sheetOrder: string[], sheets: Record<string, unknown> }
    const formulas = JSON.parse(formulaSampleFor(unitId)) as { sheetOrder: string[], sheets: Record<string, unknown> }
    images.sheetOrder.push(...formulas.sheetOrder)
    Object.assign(images.sheets, formulas.sheets)
    snapshot = JSON.stringify(images)
  }
  await saveAssetSnapshot(page, documentId, snapshot)
  return { asset, documentId, owner }
}

export interface ImageDrawing {
  readonly source: string
  readonly transform: { left: number, top: number, width: number, height: number }
  readonly sheetTransform: { from: { row: number, column: number }, to: { row: number, column: number } }
  readonly axisAlignSheetTransform: ImageDrawing['sheetTransform']
}

export function drawingsIn(snapshot: string): Record<string, ImageDrawing> {
  const parsed = JSON.parse(snapshot) as { resources: { name: string, data: string }[] }
  const resource = parsed.resources.find(item => item.name === 'SHEET_DRAWING_PLUGIN')
  if (!resource)
    throw new Error('快照里没有图片资源')
  return (JSON.parse(resource.data) as { images: { data: Record<string, ImageDrawing> } }).images.data
}

/** 分析浏览器实际截图；WebKit 的 SDK 空表画布已禁止 getImageData，不能用画布读回代替可见像素。 */
export async function imagePixels(page: Page, a1: string): Promise<{ red: number, blue: number, ink: number, placeholder: number, imageWidth: number, imageHeight: number }> {
  const clip = await sheetCanvas(page).evaluate((canvas: HTMLCanvasElement, a1) => {
    const sheet = window.__nerveEditorProbe?.univerAPI.getActiveWorkbook().getActiveSheet()
    if (!sheet)
      throw new Error('没有实际编辑器')
    const rect = sheet.getRange(a1).getCell()
    const canvasBox = canvas.getBoundingClientRect()
    return { x: canvasBox.x + rect.startX + 2, y: canvasBox.y + rect.startY + 2, width: rect.endX - rect.startX - 4, height: rect.endY - rect.startY - 4 }
  }, a1)
  const { data, info } = await sharp(await page.screenshot({ clip, scale: 'css' })).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let red = 0
  let blue = 0
  let ink = 0
  let minX = info.width
  let maxX = -1
  let minY = info.height
  let maxY = -1
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] ?? 0
    const g = data[i + 1] ?? 0
    const b = data[i + 2] ?? 0
    if (r > 150 && g < 80 && b < 100)
      red += 1
    if (b > 100 && r < 100 && g < 150)
      blue += 1
    if (r < 100 && g < 100 && b < 100)
      ink += 1
    if ((r > 150 && g < 80 && b < 100) || (b > 100 && r < 100 && g < 150)) {
      const x = (i / 4) % info.width
      const y = Math.floor(i / 4 / info.width)
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
    }
  }
  return { red, blue, ink, placeholder: placeholderPixels(data), imageWidth: maxX < 0 ? 0 : maxX - minX + 1, imageHeight: maxY < 0 ? 0 : maxY - minY + 1 }
}

export async function expectImagePixels(page: Page, a1: string, present = true): Promise<void> {
  await expect.poll(async () => {
    const pixels = await imagePixels(page, a1)
    return present ? pixels.red > 10 && pixels.blue > 10 : pixels.red === 0 && pixels.blue === 0
  }, { message: `${a1} 的真实图片像素应${present ? '可见' : '被清除'}` }).toBe(true)
}

/** 等盖着 a1 的图片换成占位：红蓝两色都没有了，看得见占位的灰线（a1 要在图片的中间几行，占位的上下边上没有线） */
export async function expectImagePlaceholderPixels(page: Page, a1: string): Promise<void> {
  await expect.poll(async () => {
    const { red, blue, placeholder } = await imagePixels(page, a1)
    return red === 0 && blue === 0 && placeholder > 10
  }, { message: `${a1} 的图片换成了占位` }).toBe(true)
}

/** 明确重试图片时，等“重新加载图片”可用、点击与等那次读取各自的时限（DEF-092）：原来没有单独的时限，按钮一直不可用时会等满整条用例 */
export const IMAGE_RETRY_TIMEOUT_MS = 30_000

/**
 * 撤掉图片故障（lift），再点“重新加载图片”（DEF-092）。给了 read 时，交回撤掉故障之后第一条符合它的响应，即明确重试的那次读取。
 * 先等按钮可用（在线、会话正常、不在重新加载中）才撤故障：离线时按钮不可用；浏览器回到在线时，页面照 P2-S2 规格新建一代、自动重读一次，
 * 故障还在，这次重读照旧失败，提示与按钮随之回来。先撤故障的话，这次重读成功，提示与按钮随之消失，点击等不到按钮（托管 Mac #11 的
 * Chromium 片）。撤故障与点击之间只隔这一次调用，其间浏览器再断网又恢复的情形不能完全排除
 */
export async function liftFaultAndRetryImages(page: Page, lift: () => Promise<void>): Promise<undefined>
export async function liftFaultAndRetryImages(page: Page, lift: () => Promise<void>, read: (response: Response) => boolean): Promise<Response>
export async function liftFaultAndRetryImages(page: Page, lift: () => Promise<void>, read?: (response: Response) => boolean): Promise<Response | undefined> {
  const retry = page.getByRole('button', { name: '重新加载图片', exact: true })
  await expect(retry).toBeEnabled({ timeout: IMAGE_RETRY_TIMEOUT_MS })
  await lift()
  if (read === undefined) {
    await retry.click({ timeout: IMAGE_RETRY_TIMEOUT_MS })
    return undefined
  }
  // 等响应也限时，与点击一起等：明确重试没有发出读取时 30 秒内报出，点击失败时这个等待也有人接住
  const [response] = await Promise.all([page.waitForResponse(read, { timeout: IMAGE_RETRY_TIMEOUT_MS }), retry.click({ timeout: IMAGE_RETRY_TIMEOUT_MS })])
  return response
}

/** 故障之后继续走真正的编辑、绘制和保存捕获，不只看页面没有报错。 */
export async function imageFailureSentinel(page: Page, documentId: string, value: string, inputFormula?: ImageInputFormula): Promise<void> {
  await setCellValue(page, 'J12', value)
  await expect.poll(async () => (await imagePixels(page, 'J12')).ink).toBeGreaterThan(10)
  await saveAndWait(page)
  const snapshot = await probeSnapshot(page)
  expect(snapshot).toContain(value)
  expect(imageSnapshotForUrlCheck(snapshot, inputFormula)).not.toMatch(/blob:|data:image/)
  const saved = await savedContent(page, documentId)
  expect(JSON.stringify(saved.snapshot)).toContain(value)
  expect(imageSnapshotForUrlCheck(JSON.stringify(saved.snapshot), inputFormula)).not.toMatch(/blob:|data:image/)
  expect(await sheetCanvas(page).screenshot()).not.toHaveLength(0)
}
