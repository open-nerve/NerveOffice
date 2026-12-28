// 文字文档图片用例的小助手（specs/doc-editor/images.spec.ts，M6-P4 S4；image-transfer.spec.ts，S5；image-float.spec.ts，S10；环绕方式的几个原在
// tables.spec.ts）：
// 选文件、粘贴与拖放文件、上传的个数与扣住上传、页头的一行提示、正文里的图片、画出来的像素，选中图片与之后的浮动工具栏、图片面板
import type { Locator, Page } from '@playwright/test'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { clickCanvas, drawingRect, pressPointOf } from './doc-editing.ts'
import { docDrawingRect, docSnapshot } from './doc-probe.ts'
import { expect } from './fixtures.ts'
import { placeholderPixels } from './image-placeholder.ts'

/** 测试图片（与服务端共用的样本）。前两张红在左、蓝在右；JPEG 按方向信息摆正之后红在右；GIF 全红；html-disguised.png 不是图片 */
export type SampleImage = 'rgba-text.png' | 'static.webp' | 'orientation.jpg' | 'single.gif' | 'html-disguised.png'

function sampleImage(name: SampleImage): string {
  return fileURLToPath(new URL(`../../../apps/api/src/modules/assets/testdata/${name}`, import.meta.url))
}

/** 执行 open（点按钮、按键），在打开的文件框里选这几张 */
export async function chooseImages(page: Page, open: () => Promise<void>, names: readonly SampleImage[]): Promise<void> {
  const picker = page.waitForEvent('filechooser', { timeout: 10_000 })
  await open()
  await (await picker).setFiles(names.map(sampleImage))
}

/** 剪贴板或拖进来的一个文件：样本图片按名字取；别的给名字与类型，不给内容时是一小段文字（空文件另有说法） */
export type TransferFile = SampleImage | { readonly name: string, readonly type: string, readonly content?: Buffer }

/** 一张纯色的图片 */
export async function plainImage(width: number, height: number, name = 'plain.png'): Promise<TransferFile> {
  return { name, type: 'image/png', content: await sharp({ create: { width, height, channels: 3, background: '#2f6fde' } }).png().toBuffer() }
}

/** count 张高的图片（120×400，纯色）：窄，几张排得进一行；高，一张就把光标推到矮的窗口外面去 */
export async function tallImages(count: number): Promise<TransferFile[]> {
  return Promise.all(Array.from({ length: count }, async (_, index) => plainImage(120, 400, `tall-${index + 1}.png`)))
}

const IMAGE_TYPES: Readonly<Record<string, string>> = { png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg', gif: 'image/gif' }

/** 交给页面的文件：内容是 base64 */
async function transferred(files: readonly TransferFile[]): Promise<{ readonly name: string, readonly type: string, readonly bytes: string }[]> {
  return Promise.all(files.map(async file => typeof file === 'string'
    ? { name: file, type: IMAGE_TYPES[file.split('.').at(-1) ?? ''] ?? '', bytes: (await readFile(sampleImage(file))).toString('base64') }
    : { name: file.name, type: file.type, bytes: (file.content ?? Buffer.from('not an image')).toString('base64') }))
}

/** 在拿到焦点的元素（SDK 的隐藏输入框，先把光标放好）上派发一次合成的粘贴，剪贴板里有这些文件；交回浏览器自己的粘贴取消了没有 */
export async function pasteFiles(page: Page, files: readonly TransferFile[], rest: { readonly html?: string, readonly text?: string } = {}): Promise<boolean> {
  return page.evaluate(({ files, html, text }) => {
    const data = new DataTransfer()
    if (html !== undefined)
      data.setData('text/html', html)
    if (text !== undefined)
      data.setData('text/plain', text)
    for (const { name, type, bytes } of files)
      data.items.add(new File([Uint8Array.from(atob(bytes), char => char.charCodeAt(0))], name, { type }))
    const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
    document.activeElement?.dispatchEvent(event)
    return event.defaultPrevented
  }, { files: await transferred(files), ...rest })
}

interface PagePoint {
  readonly x: number
  readonly y: number
}

/** 把文件拖到页面上的这一点松手；交回浏览器的默认动作（打开文件）在拖动途中与松手时都取消了没有 */
export async function dropFiles(page: Page, files: readonly TransferFile[], point: PagePoint): Promise<boolean> {
  return dropAt(page, { files: await transferred(files) }, point)
}

/** 把一个链接（从别的页面拖过来的）拖到这一点松手；交回同 dropFiles */
export async function dropLink(page: Page, url: string, point: PagePoint): Promise<boolean> {
  return dropAt(page, { files: [], url }, point)
}

/** 在这一点的元素上派发合成的 dragenter、dragover、drop；交回后两个的默认动作都取消了没有 */
async function dropAt(page: Page, content: { readonly files: Awaited<ReturnType<typeof transferred>>, readonly url?: string }, point: PagePoint): Promise<boolean> {
  return page.evaluate(({ files, url, point: { x, y } }) => {
    const data = new DataTransfer()
    if (url !== undefined) {
      data.setData('text/uri-list', url)
      data.setData('text/plain', url)
    }
    for (const { name, type, bytes } of files)
      data.items.add(new File([Uint8Array.from(atob(bytes), char => char.charCodeAt(0))], name, { type }))
    const target = document.elementFromPoint(x, y)
    if (target === null)
      throw new Error(`页面上的 (${x}, ${y}) 没有元素`)
    const events = ['dragenter', 'dragover', 'drop'].map(type => new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true, clientX: x, clientY: y }))
    for (const event of events)
      target.dispatchEvent(event)
    return events.slice(1).every(event => event.defaultPrevented)
  }, { ...content, point: { x: point.x, y: point.y } })
}

/** 扣住上传：放行之前请求不发出去。held 是扣住了几个 */
export async function holdUploads(page: Page): Promise<{ readonly held: () => number, readonly release: () => void }> {
  let release: () => void = () => {}
  const opened = new Promise<void>((resolve) => {
    release = resolve
  })
  let held = 0
  await page.route('**/api/assets', async (route) => {
    held += 1
    await opened
    await route.continue()
  })
  return { held: () => held, release: () => release() }
}

/** 之后的上传：发了几个、同时最多几个 */
export function watchUploads(page: Page): { readonly count: () => number, readonly most: () => number } {
  let count = 0
  let active = 0
  let most = 0
  const upload = (request: { method: () => string, url: () => string }): boolean => request.method() === 'POST' && new URL(request.url()).pathname === '/api/assets'
  const settled = (request: { method: () => string, url: () => string }): void => {
    if (upload(request))
      active -= 1
  }
  page.on('request', (request) => {
    if (!upload(request))
      return
    count += 1
    active += 1
    most = Math.max(most, active)
  })
  page.on('requestfinished', settled)
  page.on('requestfailed', settled)
  return { count: () => count, most: () => most }
}

/** 功能区“插入”页签上的“图片”按钮 */
export function ribbonImageButton(page: Page): Locator {
  return page.locator('[data-u-comp="ribbon-toolbar"] [data-u-command="doc.menu.image"]')
}

/** 页头里图片操作的那一行提示 */
export function imageOperation(page: Page): Locator {
  return page.locator('[data-slot="image-operation"]')
}

/** 正文里的一张图片 */
export interface DocImage {
  readonly drawingId: string
  /** 占位在正文里的偏移 */
  readonly at: number
  readonly source: string
  /** 环绕：0 嵌入型、1 衬于文字下方或浮于文字上方（看 behindDoc）、3 四周型、6 上下型（core 的 PositionedObjectLayoutType） */
  readonly layoutType: number
  readonly behindDoc: number
  readonly width: number
  readonly height: number
}

interface DrawingBody {
  readonly body: { readonly customBlocks?: readonly { readonly startIndex: number, readonly blockId: string }[] }
  readonly drawings?: Readonly<Record<string, { readonly source?: string, readonly layoutType: number, readonly behindDoc?: number, readonly docTransform: { readonly size: { readonly width?: number, readonly height?: number } } }>>
}

/** 快照的正文里的图片，按先后 */
export function docImages(snapshotText: string): DocImage[] {
  const { body, drawings = {} } = JSON.parse(snapshotText) as DrawingBody
  return (body.customBlocks ?? []).toSorted((a, b) => a.startIndex - b.startIndex).map(({ startIndex, blockId }) => {
    const drawing = drawings[blockId]
    if (drawing === undefined)
      throw new Error(`正文里有图片 ${blockId} 的占位，图片数据里没有它`)
    const { width = 0, height = 0 } = drawing.docTransform.size
    return { drawingId: blockId, at: startIndex, source: drawing.source ?? '', layoutType: drawing.layoutType, behindDoc: drawing.behindDoc ?? 0, width, height }
  })
}

/**
 * 截图比图片的矩形往里收几像素：选中图片时 SDK 的控制框（蓝色）紧贴着图片的边，图片又可能落在半个像素上（随字体与平台），
 * 照原样截会把控制框的边带进来，数成图片里的蓝色
 */
const SELECTION_FRAME = 2

/** 图片在页面上画出来的红色与蓝色像素、占位的灰线（看真实的截图：WebKit 不让读画布的像素）；画布上还没有这张图片时都是 0 */
async function imageColors(page: Page, drawingId: string): Promise<{ readonly red: number, readonly blue: number, readonly placeholder: number }> {
  const rect = await docDrawingRect(page, drawingId)
  if (rect === undefined)
    return { red: 0, blue: 0, placeholder: 0 }
  const clip = { x: rect.x + SELECTION_FRAME, y: rect.y + SELECTION_FRAME, width: rect.width - 2 * SELECTION_FRAME, height: rect.height - 2 * SELECTION_FRAME }
  const { data } = await sharp(await page.screenshot({ clip, scale: 'css' })).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let red = 0
  let blue = 0
  for (let offset = 0; offset < data.length; offset += 4) {
    const [r = 0, g = 0, b = 0] = data.subarray(offset, offset + 3)
    if (r > 150 && g < 80 && b < 100)
      red += 1
    if (b > 100 && r < 100 && g < 150)
      blue += 1
  }
  return { red, blue, placeholder: placeholderPixels(data) }
}

/** 等图片画出来：红蓝两色都看得见（png、webp 与 jpeg 的样本；present 为 false 时是等它看不见） */
export async function expectImagePainted(page: Page, drawingId: string, present = true): Promise<void> {
  await expect.poll(async () => {
    const { red, blue } = await imageColors(page, drawingId)
    return present ? red > 10 && blue > 10 : red === 0 && blue === 0
  }, { message: `图片 ${drawingId} ${present ? '画出来了' : '没有画出来'}` }).toBe(true)
}

/** 快照里一张图片的裁剪、尺寸、角度与绕排 */
export interface DrawingData {
  /** 从整张图的四边各裁掉多少，随现在的尺寸算 */
  readonly srcRect?: { readonly left?: number, readonly top?: number, readonly right?: number, readonly bottom?: number } | null
  readonly docTransform: { readonly size: { readonly width: number, readonly height: number }, readonly angle?: number }
  readonly wrapText?: number
  readonly distT?: number
  readonly distL?: number
  readonly distB?: number
  readonly distR?: number
}

export function drawingIn(snapshotText: string, drawingId: string): DrawingData {
  const drawing = (JSON.parse(snapshotText) as { drawings?: Record<string, DrawingData> }).drawings?.[drawingId]
  if (drawing === undefined)
    throw new Error(`快照里没有图片 ${drawingId}`)
  return drawing
}

/** 样本 rgba-text.png 的样子：上面一半从左到右是红（三分之一）、蓝、浅绿（八分之五起），下面一半全蓝。u、v 是横竖的比例 */
function rgbaTextColor(u: number, v: number): string {
  if (v > 1 / 2)
    return '蓝'
  if (u < 1 / 3)
    return '红'
  return u < 5 / 8 ? '蓝' : '绿'
}

/** 离两种颜色的交界多近就不看（像素）：交界处两种颜色混在一起 */
const COLOR_EDGE = 3

/**
 * 等画出来的正是数据里裁剪之后留下的那一块（图片是 rgba-text.png、没有旋转）：每隔几个像素取一点，按裁剪范围与尺寸算出那里应当是什么颜色，
 * 与真实的截图比
 */
export async function expectCropPainted(page: Page, drawingId: string, message: string): Promise<void> {
  await expect.poll(async () => {
    const rect = await docDrawingRect(page, drawingId)
    if (rect === undefined)
      return ['没有画出来']
    const { srcRect, docTransform: { size } } = drawingIn(await docSnapshot(page), drawingId)
    const { left = 0, top = 0, right = 0, bottom = 0 } = srcRect ?? {}
    const [fullWidth, fullHeight] = [size.width + left + right, size.height + top + bottom]
    const clip = { x: Math.ceil(rect.x) + SELECTION_FRAME, y: Math.ceil(rect.y) + SELECTION_FRAME, width: Math.floor(rect.width) - 2 * SELECTION_FRAME - 1, height: Math.floor(rect.height) - 2 * SELECTION_FRAME - 1 }
    const { data } = await sharp(await page.screenshot({ clip, scale: 'css' })).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const wrong: string[] = []
    for (let row = 0; row < clip.height; row += 4) {
      for (let column = 0; column < clip.width; column += 4) {
        const [x, y] = [clip.x + column + 0.5 - rect.x, clip.y + row + 0.5 - rect.y]
        const expected = rgbaTextColor((x + left) / fullWidth, (y + top) / fullHeight)
        const around = [[-COLOR_EDGE, 0], [COLOR_EDGE, 0], [0, -COLOR_EDGE], [0, COLOR_EDGE]] as const
        if (around.some(([dx, dy]) => rgbaTextColor((x + dx + left) / fullWidth, (y + dy + top) / fullHeight) !== expected))
          continue
        const at = (row * clip.width + column) * 4
        const [r = 0, g = 0, b = 0] = data.subarray(at, at + 3)
        const painted = r > 150 && g < 80 && b < 100 ? '红' : b > 100 && r < 100 && g < 150 ? '蓝' : g > 170 ? '绿' : `rgb(${r}, ${g}, ${b})`
        if (painted !== expected)
          wrong.push(`(${Math.round(x)}, ${Math.round(y)}) 应是${expected}，画的是${painted}`)
      }
    }
    // 差得多时只留几处，报错看得清
    return wrong.length > 3 ? [`${wrong.length} 处不对`, ...wrong.slice(0, 3)] : wrong
  }, { message }).toEqual([])
}

/** 等图片换成占位：图片还在原处，红蓝两色都没有了，画的是占位的灰线 */
export async function expectImagePlaceholder(page: Page, drawingId: string): Promise<void> {
  await expect.poll(async () => {
    const { red, blue, placeholder } = await imageColors(page, drawingId)
    return red === 0 && blue === 0 && placeholder > 30
  }, { message: `图片 ${drawingId} 换成了占位` }).toBe(true)
}

/** 样本 doc-all 的两张图片都在正文里、都画出来了 */
export async function expectSampleImagesPainted(page: Page): Promise<void> {
  const images = docImages(await docSnapshot(page))
  expect(images).toHaveLength(2)
  for (const { drawingId } of images)
    await expectImagePainted(page, drawingId)
}

/** 选中图片之后出现的浮动工具栏（drawing-ui 的 DocImageFloatingToolbar）：第一个按钮是环绕方式的下拉，之后是“编辑”“裁剪”“删除” */
export function imageToolbar(page: Page): Locator {
  return page.locator('[data-u-comp="doc-image-floating-toolbar"]')
}

/** 点一下图片选中它（点在哪里见 pressPointOf），等浮动工具栏出来 */
export async function selectImage(page: Page, drawingId: string): Promise<void> {
  await clickCanvas(page, pressPointOf(await drawingRect(page, drawingId)))
  await expect(imageToolbar(page), '选中图片：浮动工具栏出现').toBeVisible()
}

/** 做 act 的时候逐帧看这张图片画在哪里：先后不同的几处（左上角，取整），第一处是做之前的 */
export async function imagePath(page: Page, drawingId: string, act: () => Promise<void>): Promise<readonly string[]> {
  const watching = await page.evaluateHandle((id) => {
    const places: string[] = []
    let going = true
    const look = (): void => {
      const rect = window.__nerveDocProbe?.drawingRect(id)
      const place = rect === undefined ? '没有画出来' : `${Math.round(rect.x)}, ${Math.round(rect.y)}`
      if (places.at(-1) !== place)
        places.push(place)
      if (going)
        requestAnimationFrame(look)
    }
    look()
    return { stop: () => {
      going = false
      return places
    } }
  }, drawingId)
  await act()
  return watching.evaluate(async (watch) => {
    // SDK 放错之后约 20 毫秒自己放回来：多看几帧
    for (let frame = 0; frame < 6; frame += 1)
      await new Promise(resolve => requestAnimationFrame(resolve))
    return watch.stop()
  })
}

/** 浮动工具栏的环绕方式下拉里的各项（drawing-ui 1.0.1 的 ToolbarDropdownButton，:3304：当前的一项带 univer-bg-primary-50） */
export function wrapOptions(page: Page): Locator {
  return page.locator('[data-radix-popper-content-wrapper]').getByRole('button')
}

/** 打开浮动工具栏的环绕方式下拉。交回下拉的按钮 */
export async function openWrapMenu(page: Page): Promise<Locator> {
  const trigger = imageToolbar(page).locator('button').first()
  await trigger.click()
  await expect(wrapOptions(page).first(), '环绕方式的下拉打开').toBeVisible()
  return trigger
}

/** 浮动工具栏的下拉现在标着哪一种环绕方式：点开看当前的一项，再点一次按钮关上 */
export async function toolbarWrapStyle(page: Page): Promise<string> {
  const trigger = await openWrapMenu(page)
  const current = await wrapOptions(page).evaluateAll(buttons => buttons.filter(button => button.classList.contains('univer-bg-primary-50')).map(button => (button.textContent ?? '').trim()))
  await trigger.click()
  await expect(wrapOptions(page), '下拉关上').toHaveCount(0)
  return current.join('、')
}

/** 在浮动工具栏的下拉里点 label 那一项（点在中间：按钮的提示框不盖着它，UR-064） */
export async function chooseWrapOption(page: Page, label: string): Promise<void> {
  await openWrapMenu(page)
  await wrapOptions(page).filter({ hasText: label }).click()
}

/** 图片面板（浮动工具栏的“编辑”打开）：右侧的侧栏；左边的大纲也是这个角色，按名字认 */
export function imagePanel(page: Page): Locator {
  return page.getByRole('complementary', { name: '侧边栏' })
}

/** 图片面板里的环绕方式单选（读选中与否） */
export function panelWrapRadio(page: Page, name: string): Locator {
  return imagePanel(page).getByRole('radio', { name, exact: true })
}

/**
 * 图片面板里环绕方式的一项，点它用：design 的 Radio 是一个 label，里面的 input 宽高为 0、透明（看不见，点不了），用户点的是这个 label
 * （圆点与文字）
 */
export function panelWrapOption(page: Page, name: string): Locator {
  return imagePanel(page).locator('label[data-u-comp="radio"]').filter({ has: page.getByText(name, { exact: true }) })
}
