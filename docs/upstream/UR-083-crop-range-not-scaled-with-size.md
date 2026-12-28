# UR-083 文字文档：裁剪过的图片接着缩放、撤销或换环绕方式之后，画出来的不是留下的那一块；打开时没有图片的文档，连存下的也不对

状态：平台在适配层改好（M6-P6），没有打补丁；未发送上游。发现于 M6-P6 逐个核对入口（2026-12-28，Chromium 里实测与 `@univerjs/engine-render`、`@univerjs/drawing-ui`、`@univerjs/docs-drawing-ui` 1.0.1 的代码）。

## 现象

图片显示为 120 × 80，用裁剪框裁掉左边 20 像素，回车。之后：

| 接着做的 | 期望 | 实际 |
|---|---|---|
| 从右下角放大到 1.6 倍，文档打开时就有图片 | 裁剪范围跟着变成 32，画的还是那一块 | 存下的是 32，画出来的偏了 |
| 同上，文档打开时一张图片也没有（例如新文档里粘贴的第一张） | 同上 | 存下的是 66.7：右边多露出一块，左边少一大块 |
| 裁剪之后撤销、重做过，或者换过环绕方式，再放大 | 32 | 存下的是 26.7 |
| 再打开裁剪框，什么也不动就回车 | 还是 20 | 存下的是 16.7 |

画偏的保存、重新打开之后回到数据里的样子；存错的就一直错着。

表格里拖把手缩放没有这个问题：打开时就有的、后来插入的都量过，接着缩放、拖动、撤销、重做、再裁剪，存下的与画出来的都对（再打开裁剪框、什么也不动就回车，是另一处，见 [UR-088](UR-088-crop-frame-stays-when-page-recenters.md)，已经改好）。不拖把手而是别的办法改了大小的有：在右侧面板里填宽高；图片设成“与单元格一起移动和调整大小”之后，改列宽行高、插入删除行列、自动行高。那时 SDK 只写尺寸，裁剪范围还是原来的像素数，裁掉的又露出一截（DEF-119）。平台同样在适配层改好，需求方 2026-12-29 决定，见下。

## 根因

数据里的 `srcRect` 是从整张图的四边各裁掉多少像素，随图片**现在的尺寸**算：尺寸变成几倍，它也要变成几倍。三处没有配合好：

- **画布上的图片自己改 `srcRect`**：engine-render 的 `Image` 只要宽高变了，就按前后之比改自己的 `srcRect`（`_updateSrcRectByTransform`）。
- **照数据摆放时先摆错再摆对**：drawing-ui 的 `ImageUpdateController` 收到 `update$`，先按数据里的 `transform` 摆放，再放上数据里的 `srcRect`。文字文档里这个 `transform` 是插入时记下的，之后不更新。随后 `DrawingUpdateController` 收到 `refreshTransform$`，摆成排版算出来的尺寸，`srcRect` 又被按比例改了一次。
- **拖完写两次**：docs-drawing-ui 的 `DocDrawingTransformerController` 只写尺寸与位置，不写 `srcRect`。drawing-ui 另写一次尺寸、位置与 `srcRect`，都从画布上的图片读。谁先收到“拖完”，看文档打开时有没有图片：两边各对每份文档登记一次，drawing-ui 渲染完成时发现已有图片就登记，docs-drawing-ui 等到第一次添加图片。打开时就有图片的，drawing-ui 在前，读到的是对的；没有的，它在后，读到的已经被改过。

## 建议

- docs-drawing-ui 改尺寸时，把 `srcRect` 按同样的倍数一起写进去；拖完只留一处写。
- 照数据摆放图片用不改 `srcRect` 的那条路（`transformByStateCloseCropper` 就是），或者 `refreshTransform$` 之后再放一次数据里的 `srcRect`。

## 本项目的处理与验证

不打补丁，在文字文档的适配层处理（`apps/web/src/editor/internal-api/doc-image-crop.ts`、`doc-images/image-crop.ts`，接线在 `doc-content.ts`）：

- 正文的变更执行之前，看它是不是改了裁剪过的图片的尺寸、却没有写裁剪范围；是就按同样的倍数接进同一次变更。撤销、重做因此各一步；
- drawing-ui 拖完之后带着 `srcRect` 的那一次写入取消。裁剪框开着时是用户在裁，照写；
- SDK 每次照数据摆好图片之后，把画布上的裁剪范围照数据放回去。阅读时重新排版也会走到，所以两种打开方式都装。

表格（`internal-api/sheet-image-crop.ts`，编辑时装；换算与文字文档共用 `internal-api/crop-range.ts`）：

- 改图片的命令执行之前，看它是不是改了裁剪过的图片的尺寸、却没有写裁剪范围；是就按同样的倍数补上。拖把手、确定裁剪的本来就带着，照写；
- 随单元格改大小的，在 SDK 留的扩展口（`SheetDrawingTransformPlanService`）里补上，与行列的变动同一步撤销。自动行高不进撤销，SDK 直接改数据里的尺寸，裁剪范围也直接改。

验证：

- 单元测试 `doc-image-crop.test.ts`、`image-crop.test.ts` 用真实的 `JSONX`、图片服务、`Image`、命令与撤销。
- 浏览器用例 `specs/doc-editor/image-adjust.spec.ts`：文档打开时就有的图片、打开时没有图片的文档里粘贴的第一张，各一条，裁剪之后依次缩放、换环绕方式、拖动、再裁剪、单边拉宽，每一步都核对数据，并按截图逐点核对画出来的颜色，撤销、重做各一次，保存重开再比。处理之前失败。
- 表格：`internal-api/sheet-image-crop.test.ts` 用真实的表格与图片插件，右侧面板、列宽、行高、插入删除列、自动行高各一条；浏览器用例 `specs/editor/image-crop.spec.ts` 一条。处理之前失败。
- 上游修好之后，去掉这几处，上面的用例仍须通过。
