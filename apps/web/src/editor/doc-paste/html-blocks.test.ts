// 网页的 HTML 变成块（html-blocks.ts、html-style.ts、html-lists.ts、html-tables.ts，M6-P4 S6 spec §5）：jsdom 里解析。
// samples/ 里：wps、word-*、google-docs、web-article、web-news、malicious 是按各来源剪贴板的结构编的（M0 的验证用过的那几份）；
// web-readme、web-encyclopedia、web-docs、web-blog、web-code 是 Chromium、WebKit 从公开网页真实复制出来的（S7 §3.2），只把字换成编的“文字 n”、
// 链接与图片的地址换成 example.com、去掉与转换无关的样式；真实的 WPS 剪贴板另有样本（S7）。
// 真实浏览器里的转换在 E2E（specs/doc-editor/paste.spec.ts）
import { describe, expect, it } from 'vitest'
import { readPasteHtml } from './html-blocks.ts'
import { contentLines } from './paste-blocks.test-support.ts'
import googleDocs from './samples/google-docs.html?raw'
import malicious from './samples/malicious.html?raw'
import webArticle from './samples/web-article.html?raw'
import webBlog from './samples/web-blog.html?raw'
import webCode from './samples/web-code.html?raw'
import webDocs from './samples/web-docs.html?raw'
import webEncyclopedia from './samples/web-encyclopedia.html?raw'
import webNews from './samples/web-news.html?raw'
import webReadme from './samples/web-readme.html?raw'
import wordMac from './samples/word-mac.html?raw'
import wordWin from './samples/word-win.html?raw'
import wps from './samples/wps.html?raw'

const ASSET = '/api/assets/0a0a0a0a-0000-4000-8000-000000000000'

function read(html: string, intoCell = false) {
  return readPasteHtml(html, {
    contentWidth: 660,
    image: (source, size) => source === ASSET ? { docTransform: { size } } : undefined,
    intoCell: () => intoCell,
  })
}
const lines = (html: string): string[] => contentLines(read(html).content)
/** 去掉花括号里的样式，只看结构与文字 */
const outline = (html: string): string[] => lines(html).map(line => line.replaceAll(/\{[^}]*\}/g, ''))

describe('分段与空白', () => {
  it('<br> 分段，连着两个是一个空行，结尾的一个不多出一段', () => {
    expect(lines('<p>a<br>b<br><br>c<br></p>')).toEqual(['a', 'b', '', 'c'])
    expect(lines('<div><br></div><p>x</p>')).toEqual(['', 'x'])
  })

  it('空白并成一个，行首行尾的去掉；不间断空格是普通空格，只有它的一段是空行', () => {
    expect(lines('<p> d  e\n f <b> g</b> h </p><p>&nbsp;</p><p>i&nbsp;&nbsp;j</p>')).toEqual(['d e f g{bl:1} h', '', 'i  j'])
  })

  it('没有内容的元素不占行；块级元素各成一段，嵌套不多出空行', () => {
    expect(lines('<p></p><div><div>一</div></div><section>二<div>三</div>四</section>')).toEqual(['一', '二', '三', '四'])
  })

  it('保留空白的：换行分段，空格与制表符照原样', () => {
    expect(lines('<pre><code>if (a) {\n\treturn  1\n}\n</code></pre>')).toEqual(['if (a) {', '\treturn  1', '}'])
    expect(lines('<p style="white-space: pre-wrap">a  b\nc</p>')).toEqual(['a  b', 'c'])
    expect(lines('<p style="white-space: pre-line">a  b \n c</p>')).toEqual(['a b', 'c'])
    expect(lines('<pre><code style="white-space: inherit">a\n  b</code></pre>')).toEqual(['a', '  b'])
    expect(lines('<pre style="white-space: var(--wrap)">a\n  b</pre>')).toEqual(['a', '  b'])
  })

  it('控制字符去掉，Word 的制表位换成制表符', () => {
    expect(lines('<p>a\u0002b\u001Ac\u0008\uFEFFd</p>')).toEqual(['abcd', '（没有结尾）'])
    expect(lines('<p>a<span style="mso-tab-count:2">&nbsp;&nbsp; </span>b</p>')).toEqual(['a\t\tb', '（没有结尾）'])
  })

  it('只有一段普通文字：没有结尾，粘在一句话中间不断开；段落有自己的样式时照常成段', () => {
    expect(lines('<span>一句<b>话</b></span>')).toEqual(['一句话{bl:1}', '（没有结尾）'])
    expect(lines('<p style="line-height: 1.5">一句话</p>')).toEqual(['一句话', '（没有结尾）'])
    expect(lines('<p style="text-align: center">居中</p>')).toEqual(['horizontalAlign:2: 居中'])
    expect(lines('<h2>标题</h2>')).toEqual(['namedStyleType:5: 标题'])
  })
})

describe('文字的样式', () => {
  it.each([
    ['<b style="font-weight:normal">不粗<b>粗</b></b>', '不粗粗{bl:1}'],
    ['<em>斜</em><i>斜</i><cite>斜</cite>', '斜{it:1}斜{it:1}斜{it:1}'],
    ['<em style="font-style:normal">不斜</em>', '不斜'],
    // 网页的样式表常写 font: inherit，浏览器复制时照样带过来：沿用外层，标签不算数
    ['<span style="font-style:inherit;font-weight:inherit">不变</span><i>斜<em style="font-style:inherit">仍斜</em></i><em style="font-style:inherit">不斜</em><b style="font-weight:inherit">不粗</b>', '不变斜{it:1}仍斜{it:1}不斜不粗'],
    ['<b><i>粗斜<span style="font-style:initial;font-weight:initial">都没有</span></i></b>', '粗斜{it:1 bl:1}都没有'],
    // Safari 复制时不算 var()，原样留下；revert 是退回浏览器自己的样式。都当作没有写，看标签
    ['<b style="font-weight:var(--bold)">粗</b><strong style="font-weight:revert">粗</strong><em style="font-style:var(--slant)">斜</em><span style="font-weight:var(--bold)">不粗</span>', '粗{bl:1}粗{bl:1}斜{it:1}不粗'],
    ['<span style="font-weight:600">粗</span><span style="font-weight:500">不粗</span>', '粗{bl:1}不粗'],
    ['<del>删</del><strike>删</strike><ins>加</ins>', '删{st:1}删{st:1}加{ul:1}'],
    ['<span style="text-decoration: underline line-through">两条</span>', '两条{st:1 ul:1}'],
    // 里层写 none 取消不了外层的画线
    ['<u>外<span style="text-decoration:none">里</span></u>', '外{ul:1}里{ul:1}'],
    ['x<sup style="font-size:75%">2</sup>H<sub>2</sub>', 'x2{va:3}H2{va:2}'],
    ['<mark>标</mark><span style="background:#fff67a">亮</span>', '标{bg:#ffff00}亮{bg:#fff67a}'],
    // 透明的底透出外层的；mark 写明透明的就不标
    ['<span style="background:#fff67a">亮<span style="background-color:transparent">仍亮</span></span><mark style="background-color:transparent">不标</mark>', '亮{bg:#fff67a}仍亮{bg:#fff67a}不标'],
    ['<span style="font-size:14px">五号</span><span style="font-size:10.5000pt">五号</span>', '五号{fs:10.5}五号{fs:10.5}'],
    ['<span style="font-size:16px"><span style="font-size:1.5em">大</span></span>', '大{fs:18}'],
    ['<font face="黑体" color="red" size="5">旧写法</font>', '旧写法{ff:黑体 cl:#ff0000 fs:18}'],
    // 标签是块级的，写明了随文字排的不另起一段
    ['<div style="display:inline">甲</div><p style="display:inline">乙</p>', '甲乙'],
    // 黑字、白底是默认的样子，不写进文档；里层写回黑色时取消外层的颜色
    ['<span style="color:#000;background:white">默认</span>', '默认'],
    ['<span style="color:red">红<span style="color:rgb(0,0,0)">黑</span></span>', '红{cl:#ff0000}黑'],
  ])('%s', (html, expected) => {
    expect(lines(html)[0]).toBe(expected)
  })

  it('块的底色不带进来，白底上看不清的文字颜色也不要：深色底的块里浅色的都不要，别处只不要几乎是白色的；自己有底色的照原样', () => {
    // VS Code 深色主题复制出来的样子
    expect(lines('<div style="color:#cccccc;background-color:#1f1f1f"><div><span style="color:#c586c0">import</span> x <span style="color:#9cdcfe">y</span></div></div>')).toEqual(['import{cl:#c586c0} x y', '（没有结尾）'])
    expect(lines('<div style="background:#111;color:#fff"><p style="background:#fff;color:#ccc">浅底</p><p>深底<span style="background:#333">有底色</span></p></div>')).toEqual(['浅底{cl:#cccccc}', '深底有底色{bg:#333333 cl:#ffffff}'])
    expect(lines('<p><span style="color:#fff">白</span><span style="color:#ccc">浅灰</span></p>')[0]).toBe('白浅灰{cl:#cccccc}')
  })

  it('文字与它自己的底色太接近、看不清：浅底留着、颜色不要；深底不要', () => {
    // 深色网页里的行内代码：半透明的底按白底算成浅灰
    expect(lines('<p style="color:#f0f6fc;background-color:#0d1117">装 <code style="background-color:rgba(101,108,118,0.2)">npm</code><mark>标</mark></p>')[0]).toBe('装 npm{bg:#e0e2e4}标{bg:#ffff00}')
    // 文字的颜色是 var()，不知道是什么：黑字落在深底上
    expect(lines('<p><code style="background-color:#1f1f1f;color:var(--fg)">npm</code><span style="background:#222;color:#333">暗</span></p>')[0]).toBe('npm暗{cl:#333333}')
  })
})

describe('段落', () => {
  it('标题：h1～h5，h6 当五级；role、Word 与 WPS 的样式名、大纲级别；字号与加粗归标题自己的样式', () => {
    expect(lines([
      '<h1 style="font-size:2em;font-weight:600">一</h1>',
      '<h6>六</h6>',
      '<p role="heading" aria-level="3">三</p>',
      '<p class="MsoHeading2">二</p>',
      '<p style="mso-outline-level:4">四</p>',
      '<p class="MsoTitle">题</p>',
      '<h3><br></h3>',
    ].join(''))).toEqual(['namedStyleType:4: 一', 'namedStyleType:8: 六', 'namedStyleType:6: 三', 'namedStyleType:5: 二', 'namedStyleType:7: 四', 'namedStyleType:2: 题', ''])
  })

  it('对齐、行距（固定的按字号换成倍数）、首行缩进与左缩进', () => {
    expect(lines([
      '<div style="text-align:right"><p>右</p><p style="text-align:left">左</p></div>',
      '<p align="center">中</p>',
      '<p style="line-height:20.0pt;mso-line-height-rule:exactly"><span style="font-size:10.0pt">固定</span></p>',
      '<p style="line-height:150%">倍数</p>',
      '<div style="font-size:18px"><p style="text-indent:2em">缩进</p></div>',
      '<p style="margin-left:24.0pt;text-indent:-24.0pt">悬挂</p>',
      '<div style="font-size:18px;text-indent:2em"><p style="text-indent:inherit">沿用</p></div>',
    ].join(''))).toEqual([
      'horizontalAlign:3: 右',
      '左',
      'horizontalAlign:2: 中',
      'lineSpacing:2: 固定{fs:10}',
      'lineSpacing:1.5: 倍数',
      'indentFirstLine:36: 缩进{fs:13.5}',
      'indentStart:32 hanging:32: 悬挂',
      'indentFirstLine:36: 沿用{fs:13.5}',
    ])
  })

  it('属性里写着对象自带的名字：当作没有写', () => {
    expect(lines('<p align="constructor">甲</p><ol type="constructor"><li>乙</li></ol><table><tr><td valign="constructor">丙</td><td>丁</td></tr></table>')).toEqual(lines('<p>甲</p><ol><li>乙</li></ol><table><tr><td>丙</td><td>丁</td></tr></table>'))
  })

  it('分割线照 SDK 的样子；引用写成普通段落', () => {
    expect(lines('<p>上</p><hr><blockquote><p>引用</p></blockquote>')).toEqual(['上', 'borderBottom:(padding:5,color:#CDD0D8,width:1,dashStyle:1) spaceBelow:10: ', '引用'])
  })

  it('整个去掉的：脚本、样式、页面标题、svg、内嵌页面、表单控件、不显示的', () => {
    const html = '<title>题</title><style>p{}</style><script>1</script><svg><text>图</text></svg><iframe>页</iframe><button>按</button><select><option>选</option></select><textarea>框</textarea><p style="display:none">藏</p><p hidden>藏</p><p style="mso-hide:all">藏</p><noscript>无</noscript><p>看得见</p>'
    expect(lines(html)).toEqual(['看得见', '（没有结尾）'])
  })
})

describe('列表', () => {
  it('嵌套的层级；一项里的第二段不编号、缩进到文字的位置；中间隔开又接得上的接着编，接不上的另起', () => {
    const html = '<ol><li>一<ul><li>甲</li><li>乙<ol><li>深</li></ol></li></ul></li><li><p>二</p><p>二的第二段</p></li></ol><p>隔开</p><ol start="3"><li>三</li></ol><ol start="7"><li>七</li></ol>'
    expect(lines(html)).toEqual(['ORDER_LIST@0: 一', 'BULLET_LIST@1: 甲', 'BULLET_LIST@1: 乙', 'ORDER_LIST@2: 深', 'ORDER_LIST@0: 二', 'indentStart:21: 二的第二段', '隔开', 'ORDER_LIST@0: 三', 'ORDER_LIST@0=7: 七'])
    const ids = read(html).content.blocks.map(block => block.kind === 'paragraph' ? block.bullet?.listId : undefined)
    // 接着编的与原来是同一个列表，另起的是新的
    expect(ids[7]).toBe(ids[0])
    expect(ids[8]).not.toBe(ids[0])
  })

  it('从下一级开始的列表：SDK 把缺的上一级当成已经有一项，回到上一级时照原来的数写明起始的数', () => {
    expect(lines('<ol><ol><li>甲</li></ol><li>乙</li><li>丙</li></ol>')).toEqual(['ORDER_LIST@1: 甲', 'ORDER_LIST@0=1: 乙', 'ORDER_LIST@0: 丙'])
  })

  it('任务列表、字母编号、没有项目符号的、空的一项', () => {
    expect(lines('<ul><li><input type="checkbox" checked> 做完</li><li><input type="checkbox">没做</li></ul><ol type="a"><li>x</li><li></li></ol><ul style="list-style:none"><li>无</li></ul>'))
      .toEqual(['CHECK_LIST_CHECKED@0: 做完', 'CHECK_LIST@0: 没做', 'ORDER_LIST_QUICK_3@0: x', 'ORDER_LIST_QUICK_3@0: ', '无'])
  })

  it('Word、WPS 的编号按 mso-list 认：标记文字去掉，层级、写法与起始的数字照标记；SDK 没有的写法当文字留下', () => {
    const item = (list: string, marker: string, text: string): string => `<p class="MsoListParagraph" style="margin-left:21.0pt;text-indent:-21.0pt;mso-list:${list}"><![if !supportLists]><span style="mso-list:Ignore">${marker}<span>&nbsp;&nbsp; </span></span><![endif]>${text}</p>`
    expect(lines([
      item('l0 level1 lfo1', '1.', '一'),
      item('l0 level2 lfo1', 'a)', '甲'),
      item('l0 level2 lfo1', 'b)', '乙'),
      '<p>隔开</p>',
      item('l0 level1 lfo1', '2.', '二'),
      item('l1 level1 lfo2', '5、', '五'),
      item('l2 level1 lfo3', 'l', '圆点'),
      item('l2 level2 lfo3', 'Ø', '箭头'),
      item('l3 level2 lfo4', '1.1.', '大纲'),
      item('l4 level1 lfo5', 'i.', '罗马'),
      item('l4 level1 lfo5', 'ii.', '罗马'),
      item('l5 level1 lfo6', '一、', '中文'),
      item('l6 level1 lfo7', '①', '带圈'),
    ].join(''))).toEqual([
      'ORDER_LIST@0: 一',
      'ORDER_LIST_1@1: 甲',
      'ORDER_LIST_1@1: 乙',
      '隔开',
      'ORDER_LIST@0: 二',
      'ORDER_LIST@0=5: 五',
      'BULLET_LIST@0: 圆点',
      'BULLET_LIST@1: 箭头',
      'ORDER_LIST_2@1: 大纲',
      'ORDER_LIST_QUICK_4@0: 罗马',
      'ORDER_LIST_QUICK_4@0: 罗马',
      'indentStart:28 hanging:28: 一、中文',
      'indentStart:28 hanging:28: ①带圈',
    ])
  })

  it('列表项里的链接、开头真实的“1.”“-”都不动', () => {
    expect(lines('<ul><li>1. <a href="https://example.com/a">一</a></li><li>- 二</li></ul>')).toEqual(['BULLET_LIST@0: 1. 一{→https://example.com/a}', 'BULLET_LIST@0: - 二'])
  })
})

describe('链接与图片', () => {
  it('地址换成规范写法，不合法的去掉链接留下文字；链接的颜色与下划线用链接自己的', () => {
    expect(lines('<p><a href="HTTPS://Example.com/a b" style="color:blue;text-decoration:underline">甲</a><a href="javascript:x()">乙</a><a href="#top">丙</a><a>丁</a></p>'))
      .toEqual(['甲{→https://example.com/a%20b}乙丙丁', '（没有结尾）'])
  })

  it('链接的底色只留浅的：字总是链接自己的蓝色，做成按钮的深底上看不清', () => {
    expect(lines('<p><a href="https://example.com/a" style="background-color:#000;color:#fff">按钮</a><span style="background:#0969da"><a href="https://example.com/b">按钮</a></span><mark><a href="https://example.com/c">标出</a></mark></p>')[0])
      .toBe('按钮{→https://example.com/a}按钮{→https://example.com/b}标出{bg:#ffff00 →https://example.com/c}')
  })

  it('本平台的图片留下，别处的去掉并计数；表情图片换成文字，一两个像素的不算', () => {
    const reading = read(`<p>前<img src="${ASSET}" width="80" height="40"><img src="https://third.example/a.png" width="10" height="10"><img src="file:///C:/a.png"><img alt="😀" src="https://third.example/e.png"><img src="https://third.example/p.gif" width="1" height="1"></p>`)
    expect(contentLines(reading.content)).toEqual(['前[图 80×40]😀', '（没有结尾）'])
    expect(reading.lostImages).toBe(2)
  })

  it('尺寸先看 style 再看属性：百分比与 auto 不是尺寸，两边都知道才收', () => {
    const sized = (attributes: string): string | undefined => lines(`<p><img src="${ASSET}" ${attributes}></p>`)[0]
    expect(sized('style="width:100%;height:auto" width="80" height="40"')).toBe('[图 80×40]')
    expect(sized('style="width:3cm;height:1in"')).toMatch(/^\[图 113\.\d+×96\]$/)
    expect(sized('data-doc-transform-width=50 data-doc-transform-height=20')).toBe('[图 50×20]')
    expect(read(`<p>字<img src="${ASSET}" width="100%" height="40"></p>`).lostImages).toBe(1)
  })

  it('网页的占位图不算：data: 地址里的数据不到 128 字节', () => {
    const data = (bytes: number): string => `<img src="data:image/gif;base64,${btoa('x'.repeat(bytes))}">`
    expect(read(`<p>字${data(43)}${data(127)}</p>`)).toMatchObject({ lostImages: 0, cellImages: 0 })
    expect(read(`<p>字${data(128)}</p>`).lostImages).toBe(1)
  })

  it('表格的单元格里不放图片：不论从哪里来的都去掉，另外计数；不进单元格的照旧', () => {
    const own = `<img src="${ASSET}" width="30" height="20">`
    const other = '<img src="https://third.example/a.png" width="30" height="20">'
    const reading = read(`${own}<table><caption>表${own}</caption><tr><td>a${own}${other}</td><td><table><tr><td>内${own}</td><td>b</td></tr></table></td><td hidden>${own}</td></tr></table>`)
    expect(contentLines(reading.content)).toEqual(['[图 30×20]', 'horizontalAlign:2: 表[图 30×20]', '表格 1×2', 'a | 内\tb'])
    expect(reading).toMatchObject({ lostImages: 0, cellImages: 3 })
    // 表情图片是文字，占位图不算
    expect(read('<table><tr><td>a<img alt="😀" src="https://third.example/e.png"><img src="https://third.example/p.gif" width="1" height="1"></td><td>b</td></tr></table>')).toMatchObject({ lostImages: 0, cellImages: 0 })
  })

  it('留不住的表格（只有一格、列数太多）里的图片随内容进正文，里面套着的表格也一样', () => {
    const own = `<img src="${ASSET}" width="30" height="20">`
    expect(contentLines(read(`<table><tr><td>一格${own}<table><tr><td>内${own}</td><td>b</td></tr></table></td></tr></table>`).content)).toEqual(['一格[图 30×20]', '内[图 30×20]\tb'])
    const wide = read(`<table><tr>${`<td>${own}</td>`.repeat(64)}</tr></table>`)
    expect(contentLines(wide.content)).toEqual([Array.from({ length: 64 }).fill('[图 30×20]').join('\t'), '（没有结尾）'])
    expect(wide.cellImages).toBe(0)
  })

  it('贴进单元格时一张也不放', () => {
    const reading = read(`<p>甲<img src="${ASSET}" width="30" height="20"><img src="data:image/png;base64,${btoa('x'.repeat(200))}"></p>`, true)
    expect(contentLines(reading.content)).toEqual(['甲', '（没有结尾）'])
    expect(reading).toMatchObject({ lostImages: 0, cellImages: 2 })
  })
})

describe('表格', () => {
  it('合并的格子、列宽、底色与边框；表名成一段；表头加粗居中；嵌套的表格拆成文字', () => {
    const { content } = read([
      '<table><caption>表名</caption><colgroup><col width="100"><col width="200"></colgroup>',
      '<tbody><tr><th rowspan="2">A</th><th>B</th><th>C</th></tr>',
      '<tr><td colspan="2" style="background:#eee;border:1px dashed red;vertical-align:middle">合<br>并</td></tr>',
      '<tr><td>1</td><td><table><tr><td>内1</td><td>内2</td></tr></table></td><td><ul><li>点</li></ul></td></tr></tbody></table>',
    ].join(''))
    expect(contentLines(content)).toEqual([
      'horizontalAlign:2: 表名',
      '表格 3×3',
      '<2行1列>horizontalAlign:2: A{bl:1} | horizontalAlign:2: B{bl:1} | horizontalAlign:2: C{bl:1}',
      '<0行0列> | <1行2列>合 ¶ 并 | <0行0列>',
      '1 | 内1\t内2 | BULLET_LIST@0: 点',
    ])
    const table = content.blocks[1]
    expect(table?.kind === 'table' ? table.source.tableColumns.map(({ size }) => size.width.v) : []).toEqual([100, 200, 360])
    expect(table?.kind === 'table' ? table.source.tableRows[1]?.tableCells[1] : undefined).toMatchObject({
      columnSpan: 2,
      backgroundColor: { rgb: '#eeeeee' },
      vAlign: 3,
      borderTop: { color: { rgb: '#ff0000' }, width: { v: 1 }, dashStyle: 3 },
    })
  })

  it('网页常用 width:1px 让一列随内容收窄：当作没有写宽；窄得放不下字的放宽一点', () => {
    const widths = (...cells: string[]): number[] => {
      const [table] = read(`<table><tr>${cells.map(style => `<td style="${style}">x</td>`).join('')}</tr></table>`).content.blocks
      return table?.kind === 'table' ? table.source.tableColumns.map(({ size }) => size.width.v) : []
    }
    expect(widths('width:1px;white-space:nowrap', 'width:300px', '')).toEqual([180, 300, 180])
    expect(widths('width:30px', 'width:200px')).toEqual([40, 200])
  })

  it('文字的对齐：写明靠左的表头不居中，一路都没写的才居中；表格的 align 是它自己放在哪里，不管里面的文字', () => {
    const row = '<tr><th>甲</th><td>乙</td></tr>'
    expect(lines('<table><tr><th align="left">甲</th><th style="text-align:left">乙</th><th style="text-align:start">丙</th><th>丁</th></tr></table>')[1]).toBe('甲{bl:1} | 乙{bl:1} | 丙{bl:1} | horizontalAlign:2: 丁{bl:1}')
    expect(lines(`<table><tr style="text-align:left"><th>甲</th><td>乙</td></tr></table>`)[1]).toBe('甲{bl:1} | 乙')
    for (const align of ['center', 'right'])
      expect(lines(`<table align="${align}">${row}</table>`)[1]).toBe('horizontalAlign:2: 甲{bl:1} | 乙')
    // 样式里写的对齐照样管到格子里
    expect(lines(`<table style="text-align:right">${row}</table>`)[1]).toBe('horizontalAlign:3: 甲{bl:1} | horizontalAlign:3: 乙')
    expect(lines(`<div style="text-align:center"><table>${row}</table></div>`)[1]).toBe('horizontalAlign:2: 甲{bl:1} | horizontalAlign:2: 乙')
  })

  it('Word、WPS 的居中表格外面包着 align=center，按旧规矩显示、不管到格子里：各段照自己写的', () => {
    const cells = '<tr><td><p class=MsoNormal>甲</p></td><td><p class=MsoNormal align=center style="text-align:center">乙</p></td></tr>'
    for (const table of ['<table class=MsoTableGrid border=1>', '<table style="border-collapse:collapse;mso-table-layout-alt:fixed">'])
      expect(lines(`<div align=center>${table}${cells}</table></div>`)[1]).toBe('甲 | horizontalAlign:2: 乙')
  })

  it('表名的样式照它自己写的，没写对齐时居中；不显示的不要', () => {
    const table = (caption: string): string => lines(`<table>${caption}<tr><td>a</td><td>b</td></tr></table>`)[0] ?? ''
    expect(table('<caption style="font-size:20px;font-weight:bold;text-align:left">表名</caption>')).toBe('表名{bl:1 fs:15}')
    expect(table('<caption align="bottom">表名</caption>')).toBe('horizontalAlign:2: 表名')
    expect(table('<caption style="display:none">表名</caption>')).toBe('表格 1×2')
  })

  it('比正文宽的按比例缩小；隐藏的行不要；缺的格子补空', () => {
    const { content } = read('<table><tr><td width="900">a</td><td width="420">b</td></tr><tr style="display:none"><td>藏</td></tr><tr><td>c</td></tr></table>')
    expect(contentLines(content)).toEqual(['表格 2×2', 'a | b', 'c | '])
    const [table] = content.blocks
    expect(table?.kind === 'table' ? table.source.tableColumns.map(({ size }) => size.width.v) : []).toEqual([450, 210])
  })

  it('往下跨的格子只到自己那一组（表头、每一个表体、表尾）的末尾，不挤走下一组的格子；rowspan 为 0 是一直到这一组的末尾', () => {
    expect(lines('<table><thead><tr><th rowspan="3">甲</th><th>乙</th></tr></thead><tbody><tr><td rowspan="0">1</td><td>2</td></tr><tr><td>3</td></tr></tbody><tbody><tr><td>4</td><td>5</td></tr></tbody></table>')).toEqual([
      '表格 4×2',
      'horizontalAlign:2: 甲{bl:1} | horizontalAlign:2: 乙{bl:1}',
      '<2行1列>1 | 2',
      '<0行0列> | 3',
      '4 | 5',
    ])
    // 中间一行藏起来的：跨的是看得见的行
    expect(lines('<table><tbody><tr><td rowspan="2">1</td><td>2</td></tr><tr hidden><td>藏</td></tr><tr><td>3</td></tr></tbody><tfoot><tr><td>4</td><td>5</td></tr></tfoot></table>')).toEqual(['表格 3×2', '<2行1列>1 | 2', '<0行0列> | 3', '4 | 5'])
  })

  it('整组藏起来的行（表头、表体）不要，写在标签上、样式里的都算', () => {
    for (const attribute of ['hidden', 'style="display:none"', 'style="mso-hide:all"'])
      expect(lines(`<table><thead ${attribute}><tr><th>藏</th><th>藏</th></tr></thead><tbody><tr><td>a</td><td>b</td></tr></tbody></table>`)).toEqual(['表格 1×2', 'a | b'])
  })

  it('只有一格的是它的内容；列数太多的按文字，一行一段', () => {
    expect(lines('<table><tr><td>只有一格</td></tr></table>')).toEqual(['只有一格', '（没有结尾）'])
    const wide = `<table><tr>${'<td>x</td>'.repeat(64)}</tr><tr style="display:none"><td>藏</td></tr><tr><td>y</td><td hidden>藏</td></tr></table>`
    expect(lines(wide)).toEqual([Array.from({ length: 64 }).fill('x').join('\t'), 'y'])
  })

  it('没有一格从那里开始的行，网页里看不见：不带进来，跨着它的格子少占一行', () => {
    expect(lines('<table><tr><td rowspan="2">甲</td><td rowspan="2">乙</td></tr><tr></tr><tr><td>丙</td><td>丁</td></tr></table>'), '整行都被上面的盖住').toEqual(['表格 2×2', '甲 | 乙', '丙 | 丁'])
    expect(lines('<table><tr><td rowspan="3">甲</td><td>乙</td></tr><tr></tr><tr><td>丁</td></tr></table>'), '空的一行').toEqual(['表格 2×2', '<2行1列>甲 | 乙', '<0行0列> | 丁'])
  })

  it('跨列写得比实际的列多：没有一格从那里开始的列不算，列宽并在一起', () => {
    const cells = (...values: string[]): string => `<tr>${values.map(value => `<td>${value}</td>`).join('')}</tr>`
    expect(lines(`<table><tr><td colspan="100%">占满</td></tr>${cells('1', '2', '3')}</table>`)).toEqual(['表格 2×3', '<1行3列>占满 | <0行0列> | <0行0列>', '1 | 2 | 3'])
    const { content } = read(`<table><colgroup><col width="50"><col width="70"><col width="200"></colgroup><tr><td colspan="2">a</td><td colspan="9">b</td></tr>${'<tr><td colspan="2">c</td><td>d</td></tr>'}</table>`)
    expect(contentLines(content)).toEqual(['表格 2×2', 'a | b', 'c | d'])
    const [table] = content.blocks
    expect(table?.kind === 'table' ? table.source.tableColumns.map(({ size }) => size.width.v) : []).toEqual([120, 200])
  })

  it('行与表头上写的底色、文字颜色、粗细与对齐同样管到格子里，格子自己的优先', () => {
    const { content } = read('<table><thead style="background:#1f4e79;color:#fff"><tr style="text-align:right"><td>甲</td><td style="background:#eee;color:#333;text-align:left">乙</td></tr></thead><tbody><tr style="font-weight:bold"><td>1</td><td style="font-weight:normal">2</td></tr></tbody></table>')
    expect(contentLines(content)).toEqual(['表格 2×2', 'horizontalAlign:3: 甲{cl:#ffffff} | 乙{cl:#333333}', '1{bl:1} | 2'])
    const [table] = content.blocks
    expect(table?.kind === 'table' ? table.source.tableRows.map(row => row.tableCells.map(cell => cell.backgroundColor?.rgb)) : []).toEqual([['#1f4e79', '#eeeeee'], [undefined, undefined]])
  })

  it('表格自己写的底色是每一格的底色，不是文字的底色；格子、行写了的优先', () => {
    const colored = (attributes: string): string => `<table ${attributes}><tr><td style="color:#fff">甲</td><td style="background:#eee">乙</td></tr><tr style="background:#fff"><td>1</td><td>2</td></tr></table>`
    for (const attributes of ['style="background-color:#1f4e79;font-size:0.5em"', 'bgcolor="#1f4e79" style="font-size:0.5em"']) {
      const { content } = read(colored(attributes))
      expect(contentLines(content)).toEqual(['表格 2×2', '甲{cl:#ffffff fs:5.5} | 乙{fs:5.5}', '1{fs:5.5} | 2{fs:5.5}'])
      const [table] = content.blocks
      expect(table?.kind === 'table' ? table.source.tableRows.map(row => row.tableCells.map(cell => cell.backgroundColor?.rgb)) : []).toEqual([['#1f4e79', '#eeeeee'], [undefined, undefined]])
    }
    // 只剩内容时没有底色，看不清的浅色文字也不要
    expect(lines('<table style="background:#1f4e79;color:#fff"><tr><td>头</td></tr></table>')).toEqual(['头', '（没有结尾）'])
  })

  it('留着底色的格子里，文字的颜色照原样；只剩文字时看不清的不要', () => {
    const head = '<td style="background:#1f4e79;color:#fff">头</td>'
    expect(lines(`<table><tr>${head}<td>值</td></tr></table>`)).toEqual(['表格 1×2', '头{cl:#ffffff} | 值'])
    expect(lines(`<table><tr>${head}</tr></table>`)).toEqual(['头', '（没有结尾）'])
    expect(lines(`<table><tr><td>外<table><tr>${head}<td>值</td></tr></table></td><td>x</td></tr></table>`)).toEqual(['表格 1×2', '外 ¶ 头\t值 | x'])
  })
})

describe('留着底色的格子里', () => {
  const dark = 'background:#1f2937'
  const row = (...cells: string[]): string => `<table><tr>${cells.join('')}</tr></table>`

  it('嵌套的表格另有底色（邮件常见的排法）：写成文字的底色，字不落在外面那一格的深色底上', () => {
    const mail = '<table bgcolor="#1f2937"><tr><td>头</td></tr><tr><td><table bgcolor="#ffffff"><tr><td>正文</td><td style="background:transparent">透出白底</td><td bgcolor="#eeeeee">灰底</td></tr></table></td></tr></table>'
    expect(lines(mail)).toEqual(['表格 2×1', '头', '正文{bg:#ffffff}\t透出白底{bg:#ffffff}\t灰底{bg:#eeeeee}'])
  })

  it('里面的块与文字另有底色：同样写成文字的底色，白底也写', () => {
    expect(lines(row(`<td style="${dark}"><p style="background:#eee">浅底</p><p><span style="background:#fff">白底</span>没有</p></td>`, '<td>x</td>'))).toEqual(['表格 1×2', '浅底{bg:#eeeeee} ¶ 白底{bg:#ffffff}没有 | x'])
  })

  it('里面的底色与格子的相同：不写，浅色的字留着', () => {
    // Word 的段落底纹与单元格底纹常是同一个颜色
    expect(lines(row(`<td style="${dark}"><p style="${dark};color:#fff">同色</p><p style="background:#fff"><span style="${dark};color:#eee">又回来</span></p></td>`, '<td>x</td>'))).toEqual(['表格 1×2', '同色{cl:#ffffff} ¶ 又回来{cl:#eeeeee} | x'])
    expect(lines(row(`<td style="${dark}">${row(`<td style="${dark};color:#fff">甲</td>`, '<td style="color:#fff">乙</td>')}</td>`, '<td>x</td>'))).toEqual(['表格 1×2', '甲{cl:#ffffff}\t乙{cl:#ffffff} | x'])
  })

  it('行内写着透明的：透出外面写下来的底色', () => {
    const mail = '<table bgcolor="#1f2937"><tr><td>头</td></tr><tr><td><table bgcolor="#ffffff"><tr><td>正文<span style="background-color:transparent">续</span></td><td>x</td></tr></table></td></tr></table>'
    expect(lines(mail)[2]).toBe('正文{bg:#ffffff}续{bg:#ffffff}\tx{bg:#ffffff}')
    expect(lines(row(`<td style="background:#eee"><pre style="${dark};color:#fff"><code style="background:transparent">npm</code></pre></td>`, '<td>x</td>'))[1]).toBe('npm{bg:#1f2937 cl:#ffffff} | x')
  })

  it('半透明的底按格子的底色混；格子的底色一层一层混：深色的表格里仍是深的', () => {
    expect(lines(row('<td style="background:#0d1117;color:#f0f6fc">装 <code style="background-color:rgba(101,108,118,0.2)">npm</code></td>', '<td>x</td>'))[1]).toBe('装 {cl:#f0f6fc}npm{bg:#1f232a cl:#f0f6fc} | x')
    const { content } = read('<table style="background:#0d1117;color:#f0f6fc"><tr style="background:rgba(255,255,255,0.1)"><td>甲</td><td style="background:rgba(0,0,0,0.5)">乙</td></tr></table>')
    expect(contentLines(content)[1]).toBe('甲{cl:#f0f6fc} | 乙{cl:#f0f6fc}')
    const [table] = content.blocks
    expect(table?.kind === 'table' ? table.source.tableRows[0]?.tableCells.map(cell => cell.backgroundColor?.rgb) : []).toEqual(['#25292e', '#131517'])
  })

  it('外面的深底留不住、格子的底色混成浅的：浅色的字不要', () => {
    expect(lines(`<div style="background:#0d1117;color:#f0f6fc">${row('<td style="background:rgba(110,118,129,0.4)">甲</td>', '<td>乙</td>')}</div>`)[1]).toBe('甲 | 乙')
  })

  it('底色留不住时（拆成文字）照旧：深色底不带，看不清的浅色文字不要', () => {
    const inner = '<table bgcolor="#1f2937"><tr><td style="color:#ccc">头</td><td>值</td></tr></table>'
    expect(lines(row(`<td>外${inner}</td>`, '<td>x</td>'))).toEqual(['表格 1×2', '外 ¶ 头\t值 | x'])
    expect(contentLines(read(inner, true).content)).toEqual(['表格 1×2', '头 | 值'])
  })
})

describe('各来源的样本', () => {
  it('WPS：标题、行内样式、编号、表格与最后的空行', () => {
    expect(lines(wps)).toEqual([
      'namedStyleType:4: 季度总结{ff:微软雅黑}',
      '本季度的{ff:宋体 fs:10.5}重点{ff:宋体 bl:1 fs:10.5}是交付{ff:宋体 cl:#ff0000 fs:10.5}在线文档平台{ff:宋体 ul:1 fs:10.5}。{ff:宋体 fs:10.5}',
      'ORDER_LIST@0: 表格与文字文档{ff:宋体 fs:10.5}',
      'ORDER_LIST@0: 本地优先保存{ff:宋体 fs:10.5}',
      '表格 2×2',
      'horizontalAlign:2: 指标{ff:宋体 fs:10.5} | horizontalAlign:2: 数值{ff:宋体 fs:10.5}',
      '用户数{ff:宋体 fs:10.5} | 100{ff:Calibri fs:10.5}',
      '',
    ])
  })

  it('Word（Windows）：结构与顺序', () => {
    expect(outline(wordWin)).toEqual([
      'namedStyleType:4: 项目周报2026年第39周',
      '本周完成了文字文档的验证：斜体、下划线、删除线、H2O、x2、红色文字、黄色高亮、四号黑体。',
      'horizontalAlign:2: 居中的段落',
      'horizontalAlign:3: 右对齐的段落',
      'namedStyleType:5: 一、进展',
      'ORDER_LIST@0: 完成能力矩阵',
      'ORDER_LIST@0: 中文输入法验证',
      'ORDER_LIST_1@1: 拼音',
      'BULLET_LIST@0: 项目符号：第一条',
      'BULLET_LIST@0: 项目符号：第二条',
      'namedStyleType:5: 二、数据',
      '表格 2×3',
      '事项 | 负责人 | 状态',
      '能力矩阵 | 张三 | horizontalAlign:2: 已完成',
      '详见完整报告，或联系pm@example.com。',
    ])
  })

  it('Word（macOS）：中文编号留作文字，固定行距换成倍数，临时文件里的图片没有带进来', () => {
    expect(outline(wordMac)).toEqual([
      'namedStyleType:2: 会议纪要',
      'lineSpacing:1.9: 时间：2026年9月25日',
      'lineSpacing:1.9: 地点：三楼会议室',
      'namedStyleType:6: 议题',
      'indentStart:32 hanging:32: 一、文字文档的范围',
      'indentStart:64 hanging:32: （一）目录是否纳入',
      'indentStart:32 hanging:32: 二、中文输入法',
      'BULLET_LIST@0: 结论：先做拼音',
    ])
    expect(read(wordMac).lostImages).toBe(1)
  })

  it('Google 文档：外面包着的 b 不让全文变粗', () => {
    expect(lines(googleDocs)[1]).toBe('lineSpacing:1.38: 这是正文，其中{ff:Arial fs:11}这几个字加粗{ff:Arial bl:1 fs:11}，这几个字斜体{it:1 ff:Arial fs:11}，这几个字带下划线{ff:Arial ul:1 fs:11}。{ff:Arial fs:11}')
  })

  it('网页文章与新闻：列表、表格、六级标题与分行', () => {
    expect(outline(webArticle)).toEqual(expect.arrayContaining(['ORDER_LIST@0: 准备数据库', 'BULLET_LIST@1: PostgreSQL 17', 'ORDER_LIST@0: 配置反向代理', '表格 3×2', '第一行', '第二行（同一段里的换行）', 'namedStyleType:8: 六级标题']))
    expect(outline(webNews)).toHaveLength(9)
    expect(outline(webNews)[2]).toBe('lineSpacing:1.78 indentFirstLine:36: 记者从市政府获悉，今年以来，本市数字政务服务覆盖率达到98.5%，较去年提高3.2个百分点。')
  })

  it('真实网页·代码仓库的自述：标题旁的锚点图标不带进来，徽标图片去掉后格子空着', () => {
    expect(outline(webReadme)).toEqual([
      'namedStyleType:4: 文字1',
      '文字2',
      ...[3, 4, 5, 6, 7, 8].map(n => `BULLET_LIST@0: 文字${n}`),
      '文字9 文字10文字11',
      'BULLET_LIST@0: 文字12 文字13 文字14 文字15文字16 文字17文字18',
      'BULLET_LIST@0: 文字19 文字20文字21',
      '文字22 文字23 文字24 文字25 文字26',
      '文字27文字28',
      'namedStyleType:5: 文字29',
      '表格 4×2',
      // 网页上第二个表头写着 align="left"
      'horizontalAlign:2: 文字30 | 文字31',
      '文字32 | ',
      '文字33 | ',
      '文字34 | ',
    ])
    // 行内代码的浅灰底留着
    expect(lines(webReadme)[8]).toContain('文字10{ff:SFMono-Regular bg:#f0f1f3 fs:10 →https://example.com/')
    expect(read(webReadme)).toMatchObject({ lostImages: 0, cellImages: 3 })
  })

  it('真实网页·百科：信息框是表格，占满一行的图片去掉；引用标记是上标，注释里的方括号也在', () => {
    const [first, table, image, ...rest] = outline(webEncyclopedia)
    expect([first, table, image]).toEqual(['horizontalAlign:2: 文字1', '表格 10×2', '<1行2列> | <0行0列>'])
    expect(rest.slice(0, 5)).toEqual([
      'lineSpacing:1.2: 文字2文字3 | lineSpacing:1.35: 文字4文字5文字6文字7',
      'lineSpacing:1.2: 文字8 | lineSpacing:1.35: 文字9',
      'lineSpacing:1.2: 文字10 | lineSpacing:1.35: 文字11文字12文字13文字14',
      'lineSpacing:1.2: 文字15 | lineSpacing:1.35: 文字16\u200B文字17文字18文字19文字20文字21文字22文字23',
      'lineSpacing:1.2: 文字24 | lineSpacing:1.2: 文字25 ¶ lineSpacing:1.2: 文字26\u200B文字27文字28文字29文字30',
    ])
    expect(outline(webEncyclopedia).at(-2)).toBe('namedStyleType:5: 文字95')
    // 表名写着粗体与自己的字号
    expect(lines(webEncyclopedia)[0]).toMatch(/文字1\{bl:1 .*fs:13\}$/)
    expect(lines(webEncyclopedia)[3]).toMatch(/文字4\{cl:#101418 fs:10\.5\}文字5\{va:3 →https:\/\/example\.com\/\d+\}文字6\{va:3/)
    // 样式表写了 font: inherit 的不变斜：这一段网页里没有一个斜体字
    expect(lines(webEncyclopedia).filter(line => line.includes('it:1'))).toEqual([])
    expect(read(webEncyclopedia)).toMatchObject({ lostImages: 0, cellImages: 1 })
  })

  it('真实网页·技术文档（WebKit）：格子里嵌着两级列表；标题本身是链接', () => {
    expect(outline(webDocs)).toEqual([
      '表格 7×2',
      '文字1 | 文字2',
      ['文字3 | 文字4', 'ORDER_LIST@0: 文字5 文字6 文字7', 'ORDER_LIST@0: 文字8 文字9 文字10', 'ORDER_LIST@0: 文字11 文字12 文字13', 'ORDER_LIST@0: 文字14', 'BULLET_LIST@1: 文字15 文字16', 'BULLET_LIST@1: 文字17 文字18', 'ORDER_LIST@0: 文字19 文字20 文字21'].join(' ¶ '),
      '文字22 | 文字23',
      '文字24 | 文字25',
      '文字26 | 文字27',
      '文字28 | 文字29',
      '文字30 | 文字31',
      'namedStyleType:5: 文字32',
      '文字33文字34文字35',
      'namedStyleType:6: 文字36',
      '文字37 ',
    ])
    // 表头写着 font-weight: var(…)，网页上是粗的
    expect(lines(webDocs).slice(1, 8).filter(line => /^文字\d+\{[^}]*bl:1/.test(line))).toHaveLength(7)
    expect(lines(webDocs).filter(line => line.startsWith('namedStyleType'))).toEqual(['namedStyleType:5: 文字32{ff:Inter →https://example.com/11}', 'namedStyleType:6: 文字36{ff:Inter →https://example.com/13}'])
  })

  it('真实网页·博客（WebKit）：段落的行距与左边距，别处的图片去掉并计数', () => {
    expect(outline(webBlog)).toEqual([
      'namedStyleType:5: 文字1',
      'lineSpacing:1.23 indentStart:18.8: 文字2文字3文字4',
      'namedStyleType:5: 文字5',
      'lineSpacing:1.23 indentStart:18.8: 文字6',
      'lineSpacing:1.23 indentStart:18.8: 文字7',
    ])
    expect(read(webBlog)).toMatchObject({ lostImages: 3, cellImages: 0 })
  })

  it('真实网页·带高亮的代码：一行一段，缩进、空行与每一小段的颜色都在', () => {
    const code = outline(webCode).slice(1, 14).map(line => line.replace(/^lineSpacing:1\.\d+: /, ''))
    expect(code).toEqual([
      '文字4 文字5 文字6文字7文字8文字9文字10文字11',
      '文字12',
      '文字13 文字14 文字15 文字16文字17',
      '    文字18 文字19 文字20',
      '    文字21文字22文字23文字24',
      '文字25 文字26 文字27 文字28文字29',
      '    文字30文字31文字32文字33',
      '文字34 文字35 文字36 文字37文字38',
      '    文字39文字40文字41文字42',
      '文字43文字44',
      '    文字45文字46文字47文字48',
      '',
      '文字49',
    ])
    expect(lines(webCode)[3]).toContain('文字13{ff:Menlo bl:1 cl:#008000 fs:11.5}')
    // 段落里的行内代码写着 white-space: unset：照段落并空白，不当成保留空白的
    expect(outline(webCode)[0]).toBe('lineSpacing:1.6: 文字1 文字2 文字3')
  })

  it('恶意网页：脚本与危险的链接不进来，文字都在', () => {
    expect(lines(malicious)).toEqual([
      '正常文字脚本链接、大小写混合、数据链接、VB 链接、带事件的正常链接{→https://example.com/ok}。',
      '事件属性图片',
      '本站相对地址{→/relative/path}与文档内锚点',
    ])
  })
})
