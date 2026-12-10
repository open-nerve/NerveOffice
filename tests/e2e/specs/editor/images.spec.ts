import { expectAssetHeaders, saveAssetSnapshot, uploadAsset } from '../../support/asset-protocol.ts'
import { browserReturns, countBrowserReturns } from '../../support/browser-online.ts'
import { createUser } from '../../support/database.ts'
import { probeSnapshot, setCellValue } from '../../support/editor-probe.ts'
import { expect, test } from '../../support/fixtures.ts'
import { drawingsIn, expectImagePixels, imageFailureSentinel, imagePixels, liftFaultAndRetryImages, prepareImageDocument as prepare } from '../../support/image-editor.ts'
import { imageSample } from '../../support/image-sample.ts'
import { loginThroughApi } from '../../support/session.ts'
import { createSheetThroughApi, EDITOR_TEST_TIMEOUT, exitEditing, openAndEnterEditing, reloadAndEnterEditing, saveAndWait, savedContent, selectCell, sheetCanvas, sheetTab } from '../../support/sheet.ts'

test.describe.configure({ timeout: EDITOR_TEST_TIMEOUT })

test.describe('平台图片实例的实际 SDK 路径', { tag: '@test-build' }, () => {
  test('US-M5-07 IMAGE 首次失败后恢复的实际图片尺寸，与重新打开后完全一致', async ({ page }, testInfo) => {
    // 原件纵向，平台占位横向；相同比例的样本会掩盖占位尺寸沿用。
    const { asset, documentId } = await prepare(page, { portrait: true })
    const path = `**${asset.url}`
    await page.route(path, async route => route.fulfill({ status: 200, headers: { 'Content-Type': 'image/png', 'X-Asset-Status': '503' }, body: 'unavailable' }))
    await openAndEnterEditing(page, documentId, 'steady')
    await expect(page.getByText('部分图片暂时无法显示', { exact: true })).toBeVisible()
    await liftFaultAndRetryImages(page, async () => page.unroute(path))
    await expectImagePixels(page, 'D8')
    const restored = await imagePixels(page, 'D8')
    // 正常保存并释放编辑权，再重开核对图片；不依赖 unload 送达或租约过期。
    await exitEditing(page, 'steady')
    await reloadAndEnterEditing(page, 'steady')
    await expectImagePixels(page, 'D8')
    const reopened = await imagePixels(page, 'D8')
    await testInfo.attach('恢复与重开后的实际尺寸', { body: JSON.stringify({ restored, reopened }), contentType: 'application/json' })
    expect({ width: restored.imageWidth, height: restored.imageHeight }).toEqual({ width: reopened.imageWidth, height: reopened.imageHeight })
    await imageFailureSentinel(page, documentId, '图片尺寸恢复后保存哨兵')
  })

  test('US-M5-07 实际 SDK 图元的原生图片损坏后，后续单元格仍能绘制和保存', async ({ page }) => {
    const { documentId } = await prepare(page)
    await openAndEnterEditing(page, documentId, 'steady')
    await expectImagePixels(page, 'C3')
    const broken = await page.evaluate(async () => {
      const images = window.__nerveEditorProbe?.images
      const image = images?.element('first')
      if (!image || !images)
        throw new Error('实际图片没有解码')
      // 只破坏该实际图元的原生元素；没有替换全局 Image/canvas，也没有修改模型或创建另一个渲染器。
      await new Promise<void>((resolve) => {
        // 让这个元素保持坏图，固定 SDK 内置占位图接管之前的绘制边界；不影响其他元素或画布。
        image.addEventListener('error', (event) => {
          event.stopImmediatePropagation()
          resolve()
        }, { capture: true, once: true })
        image.src = 'data:image/png;base64,AAAA'
      })
      images.redraw()
      return { complete: image.complete, width: image.naturalWidth }
    })
    expect(broken).toEqual({ complete: true, width: 0 })
    await imageFailureSentinel(page, documentId, '坏图之后的真实绘制哨兵')
  })

  test('US-M5-05 浮图、单元格图片和 IMAGE 经正式资源读取，实际图元完成解码且模型无临时地址', async ({ page }, testInfo) => {
    const { asset, documentId } = await prepare(page)
    const replies: import('@playwright/test').Response[] = []
    page.on('response', (response) => {
      if (new URL(response.url()).pathname === asset.url)
        replies.push(response)
    })
    await openAndEnterEditing(page, documentId, 'steady')
    await expect.poll(async () => page.evaluate(() => {
      const images = window.__nerveEditorProbe?.images
      return ['first', 'second'].map((id) => {
        const image = images?.element(id)
        return image === undefined ? null : { complete: image.complete, width: image.naturalWidth, height: image.naturalHeight, blob: image.src.startsWith('blob:') }
      })
    })).toEqual(Array.from({ length: 2 }, () => ({ complete: true, width: asset.width, height: asset.height, blob: true })))
    expect(replies.length).toBeGreaterThan(0)
    for (const response of replies) {
      await expectAssetHeaders(response, 200, asset.mimeType)
      expect(response.request().resourceType()).toBe('fetch')
      expect((await response.request().allHeaders())['cache-control']).toMatch(/no-cache|no-store/)
    }
    const snapshot = await probeSnapshot(page)
    expect(snapshot).toContain(asset.url)
    expect(snapshot).not.toMatch(/blob:|data:image/)
    expect(await page.evaluate(() => window.__nerveEditorProbe?.openCheck)).toEqual({ ok: true })
    for (const a1 of ['C3', 'F3', 'A8', 'D8'])
      await expectImagePixels(page, a1)
    await testInfo.attach('实际编辑器图片', { body: await sheetCanvas(page).screenshot(), contentType: 'image/png' })
  })

  test('US-M5-05 同源图片移动缩放、换源和撤销重做互不污染，切表及重开后二次保存稳定', async ({ page }) => {
    const { asset, documentId } = await prepare(page)
    const other = await uploadAsset(page, 'palette.png')
    await openAndEnterEditing(page, documentId, 'steady')
    await expectImagePixels(page, 'F3')
    const second = await page.evaluateHandle(() => window.__nerveEditorProbe?.images.element('second'))
    const secondSource = await second.evaluate(image => image?.src)
    expect(secondSource).toMatch(/^blob:/)
    expect(await page.evaluate(async (source) => {
      // FOverGridImage 是该次查询的值对象，每步从实际服务重新取；不把旧 transform 写回。
      const current = () => {
        const image = window.__nerveEditorProbe?.univerAPI.getActiveWorkbook().getActiveSheet().getImages().find(image => image.getId() === 'first')
        if (!image)
          throw new Error('没有第一张真实图片')
        return image
      }
      const moved = await current().setPositionAsync(9, 2)
      const resized = await current().setSizeAsync(160, 100)
      const probe = window.__nerveEditorProbe
      if (!probe)
        throw new Error('没有编辑器探针')
      const snapshot = JSON.parse(probe.snapshot()) as { id: string, resources: { name: string, data: string }[] }
      const resource = snapshot.resources.find(item => item.name === 'SHEET_DRAWING_PLUGIN')
      if (!resource)
        throw new Error('没有当前图片模型')
      const image = (JSON.parse(resource.data) as { images: { data: { first: object } } }).images.data.first
      // setSource 会先修改它持有的模型对象；正式命令使用独立 payload，保留正确的旧值与 undo。
      const replaced = await probe.univerAPI.executeCommand('sheet.command.set-sheet-image', { unitId: snapshot.id, drawings: [{ ...image, source }] })
      return [moved, resized, replaced]
    }, other.url)).toEqual([true, true, true])
    await expect.poll(async () => page.evaluate(() => window.__nerveEditorProbe?.images.element('first')?.src)).not.toBe(secondSource)
    expect(await second.evaluate(image => image?.src)).toBe(secondSource)
    await expectImagePixels(page, 'F3')
    await expect.poll(async () => drawingsIn(await probeSnapshot(page)).first).toMatchObject({ source: other.url, transform: { width: 160, height: 100 }, sheetTransform: { from: { row: 9, column: 2 } } })
    expect(await page.evaluate(async () => window.__nerveEditorProbe?.univerAPI.executeCommand('univer.command.undo'))).toBe(true)
    await expect.poll(async () => drawingsIn(await probeSnapshot(page)).first?.source).toBe(asset.url)
    expect(await page.evaluate(async () => window.__nerveEditorProbe?.univerAPI.executeCommand('univer.command.redo'))).toBe(true)
    await expect.poll(async () => drawingsIn(await probeSnapshot(page)).first?.source).toBe(other.url)
    const changed = drawingsIn(await probeSnapshot(page))
    await sheetTab(page, '切表对照').click()
    await sheetTab(page, '图片复核').click()
    await expectImagePixels(page, 'F3')
    await saveAndWait(page)
    expect(drawingsIn(await probeSnapshot(page))).toEqual(changed)
    await exitEditing(page, 'steady')
    await reloadAndEnterEditing(page, 'steady')
    await expectImagePixels(page, 'F3')
    expect(drawingsIn(await probeSnapshot(page))).toEqual(changed)
    await imageFailureSentinel(page, documentId, '图片变换后二次保存')
    expect(drawingsIn(JSON.stringify((await savedContent(page, documentId)).snapshot))).toEqual(changed)
    await second.dispose()
  })

  test('US-M5-05 真实自动行高保持 Position 尺寸并更新锚点，Both 随行增高；显式行高撤销重做和重开稳定', async ({ page }) => {
    const { documentId } = await prepare(page, { secondAnchor: '1' })
    await openAndEnterEditing(page, documentId, 'steady')
    await setCellValue(page, 'A4', '自动行高')
    await page.evaluate(() => window.__nerveEditorProbe?.univerAPI.getActiveWorkbook().getActiveSheet().getRange('A4').setFontSize(48))
    await expect.poll(async () => drawingsIn(await probeSnapshot(page)).second?.transform.height).toBeGreaterThan(80)
    const automatic = drawingsIn(await probeSnapshot(page))
    expect(automatic.first).toMatchObject({ transform: { width: 120, height: 80 } })
    expect(automatic.first?.sheetTransform.to.row).toBeLessThan(6)
    expect(automatic.first?.axisAlignSheetTransform).toEqual(automatic.first?.sheetTransform)
    await expectImagePixels(page, 'C3')
    await expectImagePixels(page, 'F3')
    await page.evaluate(() => window.__nerveEditorProbe?.univerAPI.getActiveWorkbook().getActiveSheet().setRowHeight(3, 100))
    await expect.poll(async () => drawingsIn(await probeSnapshot(page)).second?.transform.height).toBe(160)
    const explicit = drawingsIn(await probeSnapshot(page))
    expect(explicit.first).toMatchObject({ transform: { width: 120, height: 80 } })
    expect(await page.evaluate(async () => window.__nerveEditorProbe?.univerAPI.executeCommand('univer.command.undo'))).toBe(true)
    await expect.poll(async () => drawingsIn(await probeSnapshot(page))).toEqual(automatic)
    expect(await page.evaluate(async () => window.__nerveEditorProbe?.univerAPI.executeCommand('univer.command.redo'))).toBe(true)
    await expect.poll(async () => drawingsIn(await probeSnapshot(page))).toEqual(explicit)
    await saveAndWait(page)
    await exitEditing(page, 'steady')
    await reloadAndEnterEditing(page, 'steady')
    expect(drawingsIn(await probeSnapshot(page))).toEqual(explicit)
    await imageFailureSentinel(page, documentId, '自动行高后第二次保存')
    expect(drawingsIn(JSON.stringify((await savedContent(page, documentId)).snapshot))).toEqual(explicit)
  })

  for (const failure of ['401', '404', '500', '503', 'broken', 'offline'] as const) {
    // 打开并进入编辑时最多读几次：阅读、编辑各一实例，身份未变化最多各一读；401 还触发既有本机会话撤权，本人复核后可新建一代
    // （同代不重试），真实撤权后最多各补一读
    const firstReads = failure === '401' ? 4 : 2

    test(`US-M5-07 图片 ${failure} 后仍能编辑绘制保存；明确重试恢复三种图片，不自动循环请求`, async ({ page }) => {
      const { asset, documentId } = await prepare(page)
      await countBrowserReturns(page)
      let reads = 0
      const path = `**${asset.url}`
      await page.route(path, async (route) => {
        reads += 1
        if (failure === 'offline') {
          await route.abort('internetdisconnected')
          return
        }
        if (failure === '401') {
          await route.fulfill({ status: 401, json: { error: { code: 'UNAUTHENTICATED', message: '图片会话验证失败', requestId: 'image-story' } } })
          return
        }
        await route.fulfill({ status: 200, contentType: 'image/png', headers: { 'x-asset-status': failure === 'broken' ? '200' : failure, 'cache-control': 'no-store' }, body: 'deliberately invalid image bytes' })
      })
      await openAndEnterEditing(page, documentId, 'steady')
      await expect(page.getByText('部分图片暂时无法显示', { exact: true })).toBeVisible()
      for (const a1 of ['C3', 'F3', 'A8', 'D8'])
        await expectImagePixels(page, a1, false)
      // 浏览器真实回到在线时，失败的图片按 P2-S2 规格新建一代、再读一次（托管 Mac 第 5 轮：虚拟机真实断网约 3～5 秒，需求方
      // 2026-11-11 决定判定与规格一致）。回到在线的次数都在读取次数之后再记：页面先记下回到在线、才因此发出读取，后记的次数一定包含
      // 已经记进读取次数的那些读取的起因
      const before = reads
      const returnsByBefore = await browserReturns(page)
      expect(before).toBeGreaterThan(0)
      // 浏览器每回到在线一次，最多再读一次
      expect(before).toBeLessThanOrEqual(firstReads + returnsByBefore)
      await imageFailureSentinel(page, documentId, `${failure} 后编辑绘制与捕获`)
      const after = reads
      const returns = await browserReturns(page)
      // 编辑、绘制与保存期间：浏览器从没回到在线就一次也不许多读（不自动循环请求）；回到过在线时，每一次最多带来一次读取。
      // 按至今回到在线的总次数，不按这段期间的次数：回到在线在记下 before 之前、它带来的读取在之后，也是规格允许的那一次
      expect(after - before, `至今浏览器回到在线 ${returns} 次`).toBeLessThanOrEqual(returns)
      expect(after, `至今浏览器回到在线 ${returns} 次`).toBeLessThanOrEqual(firstReads + returns)
      const response = await liftFaultAndRetryImages(page, async () => page.unroute(path), response => new URL(response.url()).pathname === asset.url)
      await expectAssetHeaders(response, 200, asset.mimeType)
      for (const a1 of ['C3', 'F3', 'A8', 'D8'])
        await expectImagePixels(page, a1)
      await expect(page.getByText('部分图片暂时无法显示', { exact: true })).toBeHidden()
      await imageFailureSentinel(page, documentId, `${failure} 恢复后二次保存`)
    })
  }

  test('US-M5-07 图片读取失败之后浏览器断网再恢复：失败的图片按规格新建一代、只再读一次，之后编辑、绘制与保存不再请求', async ({ page, context }) => {
    // P2-S2 规格：普通失败本代内不自动循环重读；联网恢复创建新代（托管 Mac 第 5 轮：虚拟机真实断网又恢复时页面这样读了一次，
    // 需求方 2026-11-11 决定补这条确定的用例）。断网与恢复用浏览器的离线模拟，页面收到的是同一对 online、offline 事件
    const { asset, documentId } = await prepare(page)
    await countBrowserReturns(page)
    let reads = 0
    await page.route(`**${asset.url}`, async (route) => {
      reads += 1
      await route.fulfill({ status: 200, contentType: 'image/png', headers: { 'x-asset-status': '503', 'cache-control': 'no-store' }, body: 'deliberately invalid image bytes' })
    })
    await openAndEnterEditing(page, documentId, 'steady')
    const notice = page.getByText('部分图片暂时无法显示', { exact: true })
    await expect(notice).toBeVisible()
    for (const a1 of ['C3', 'F3', 'A8', 'D8'])
      await expectImagePixels(page, a1, false)
    const before = reads
    expect(before).toBeGreaterThan(0)
    expect(await browserReturns(page), '用例开始前浏览器没有离线过').toBe(0)
    const connectionNotice = page.getByText('此操作需要联网，连接恢复后可继续。', { exact: true })
    await context.setOffline(true)
    try {
      // 页面认出了离线（连接不可用时说明要联网）：之后再恢复，页面看到的才是"由离线回到在线"
      await expect(connectionNotice).toBeVisible()
    }
    finally {
      await context.setOffline(false)
    }
    // 提示条消失会移动画布：等页面确认连接恢复再按坐标操作（与 image-production.spec.ts 的离线用例相同）
    await expect(connectionNotice).toBeHidden()
    await expect.poll(() => reads, { message: '回到在线之后失败的图片新建一代、再读一次' }).toBe(before + 1)
    expect(await browserReturns(page)).toBe(1)
    await expect(notice, '再读仍然失败，提示照旧').toBeVisible()
    await imageFailureSentinel(page, documentId, '断网恢复之后编辑绘制与捕获')
    expect(reads, '这一代之后编辑、绘制与保存不再请求这张图').toBe(before + 1)
    expect(await browserReturns(page)).toBe(1)
  })

  test('US-M5-07 明确重试开始时浏览器离线、之后恢复：恢复时的自动重读仍然失败，明确重试照常恢复图片（DEF-092）', async ({ page, context }) => {
    // 托管 Mac #11 的 Chromium 片：浏览器在撤掉故障之前离线、之后恢复。恢复时页面照 P2-S2 规格新建一代、自动重读一次；故障已经撤掉的话，
    // 这次重读成功，失败提示与“重新加载图片”随之消失，点击等不到按钮。这里在离线期间开始明确重试，再恢复在线
    const { asset, documentId } = await prepare(page)
    await countBrowserReturns(page)
    let reads = 0
    const path = `**${asset.url}`
    await page.route(path, async (route) => {
      reads += 1
      await route.fulfill({ status: 200, contentType: 'image/png', headers: { 'x-asset-status': '503', 'cache-control': 'no-store' }, body: 'deliberately invalid image bytes' })
    })
    await openAndEnterEditing(page, documentId, 'steady')
    const notice = page.getByText('部分图片暂时无法显示', { exact: true })
    await expect(notice).toBeVisible()
    for (const a1 of ['C3', 'F3', 'A8', 'D8'])
      await expectImagePixels(page, a1, false)
    const before = reads
    expect(before).toBeGreaterThan(0)
    const connectionNotice = page.getByText('此操作需要联网，连接恢复后可继续。', { exact: true })
    await context.setOffline(true)
    await expect(connectionNotice).toBeVisible()
    await expect(page.getByRole('button', { name: '重新加载图片', exact: true }), '离线期间不能重新加载图片').toBeDisabled()
    const retrying = liftFaultAndRetryImages(page, async () => page.unroute(path), response => new URL(response.url()).pathname === asset.url)
    await context.setOffline(false)
    const response = await retrying
    // 撤掉故障之后的读取不再经过拦截、不计数：多出的这一次是回到在线时的自动重读，它在撤掉故障之前、照旧失败
    expect(reads, '回到在线时自动重读一次、仍然失败，之后才撤掉故障').toBe(before + 1)
    expect(await browserReturns(page)).toBe(1)
    await expectAssetHeaders(response, 200, asset.mimeType)
    await expect(connectionNotice).toBeHidden()
    for (const a1 of ['C3', 'F3', 'A8', 'D8'])
      await expectImagePixels(page, a1)
    await expect(notice).toBeHidden()
  })

  test('US-M5-07 单元格图片第一次读取失败、清空这一格之后恢复联网，撤销时重新显示图片（M5-P9 CX3）', async ({ page, context }) => {
    // 清除与撤销复用同一个工作表骨架，core 的 ImageCacheMap 命中直接返回缓存里的占位元素；回到在线的刷新时这张图已不在文档里、
    // 不读取（M5R-M-11），页头的失败提示也随刷新清掉。撤销之后的绘制必须经命中通知补读，否则一直是占位、也没有重试入口。
    // A8 的单元格图片用一张只有它引用的图片，浮图与 D8 的 IMAGE 照常用另一张
    const owner = await createUser('sdk-images')
    await loginThroughApi(page, owner)
    const shared = await uploadAsset(page)
    const cell = await uploadAsset(page)
    expect(cell.url).not.toBe(shared.url)
    const documentId = await createSheetThroughApi(page, '图片撤销补读复核')
    await saveAssetSnapshot(page, documentId, separateCellImage((await savedContent(page, documentId)).snapshot.id, shared.url, cell.url))
    // 阅读与编辑各是一个实例（进入编辑重建），两次读取都失败；图片服务在撤销之前才恢复
    let failing = true
    let reads = 0
    const path = `**${cell.url}`
    await page.route(path, async (route) => {
      reads += 1
      if (failing) {
        await route.fulfill({ status: 200, headers: { 'Content-Type': 'image/png', 'X-Asset-Status': '503' }, body: 'unavailable' })
        return
      }
      await route.continue()
    })
    try {
      await openAndEnterEditing(page, documentId, 'steady')
      const notice = page.getByText('部分图片暂时无法显示', { exact: true })
      await expect(notice).toBeVisible()
      await expectImagePixels(page, 'A8', false)
      await expectImagePixels(page, 'D8')
      const opened = reads
      expect(opened).toBeGreaterThan(0)
      // 清空 A8（与 Delete 键同一个 SDK 命令）：这张图不再被文档引用
      await selectCell(page, 'A8')
      expect(await page.evaluate(async () => window.__nerveEditorProbe?.univerAPI.executeCommand('sheet.command.clear-selection-content'))).toBe(true)
      await expect.poll(async () => (await probeSnapshot(page)).includes(cell.url), { message: 'A8 清空之后快照不再引用这张图' }).toBe(false)
      const connectionNotice = page.getByText('此操作需要联网，连接恢复后可继续。', { exact: true })
      await context.setOffline(true)
      try {
        await expect(connectionNotice).toBeVisible()
      }
      finally {
        await context.setOffline(false)
      }
      await expect(connectionNotice).toBeHidden()
      // 回到在线的刷新清掉了失败提示；已删除、没有像素的这张图不读取
      await expect(notice).toBeHidden()
      expect(reads, '刷新不读取已不在文档里的图').toBe(opened)
      failing = false
      expect(await page.evaluate(async () => window.__nerveEditorProbe?.univerAPI.executeCommand('univer.command.undo'))).toBe(true)
      await expect.poll(async () => (await probeSnapshot(page)).includes(cell.url), { message: '撤销之后快照重新引用这张图' }).toBe(true)
      await expectImagePixels(page, 'A8')
      expect(reads, '撤销之后的显示补读一次').toBe(opened + 1)
      await expect(notice).toBeHidden()
      await imageFailureSentinel(page, documentId, '撤销补读之后编辑绘制与保存')
    }
    finally {
      await page.unroute(path)
    }
  })
})

/** 真实 SDK 样本里 A8 单元格图片的形状（image-sample.ts 的 imageSample） */
interface SampleWithCellImage {
  readonly sheets: { readonly images?: { readonly cellData: Record<string, Record<string, { readonly p: { readonly drawings: Record<string, { source: string }> } }>> } }
}

/** 图片样本，但 A8 的单元格图片换成只有它引用的另一张图（M5-P9 CX3） */
function separateCellImage(unitId: string, shared: string, cell: string): string {
  const sample = JSON.parse(imageSample(unitId, shared)) as SampleWithCellImage
  const a8 = sample.sheets.images?.cellData['7']?.['0']
  if (a8 === undefined)
    throw new Error('样本缺少 A8 的单元格图片')
  for (const drawing of Object.values(a8.p.drawings))
    drawing.source = cell
  return JSON.stringify(sample)
}
