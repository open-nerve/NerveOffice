// 文字文档插件档案 doc@1（插件档案 v1 §2，M6-P2 S3）。
// 档案是数据：插件清单、注册顺序、影响数据的配置、声明的资源名都集中在这里；
// 增删插件、改影响数据的配置、升级 SDK 都按数据格式变更处理（00 号计划书 §8.7），先做保存重开回归。
// 资源的白名单与规则在 contracts（documents/profile-resources.ts，服务端的快照检查共用）：各组按那里的名称声明资源
// （写错名字类型检查不通过），单元测试核对各组声明的合起来等于白名单。
// 插件按组注册，组内与组间的顺序照插件档案（官方 preset 的写法）。不注册：公式引擎（文字文档启用的插件都不依赖它，M0-P5）、
// 目录块（大纲侧栏代替）、排版 Worker（DEF-007：M6-P2 S9 定为 doc@1 不启用，ADR-028 §3）、network、遥测、评论，以及移动端的插件。
// 界面的配置按这次的打开方式（EditorAccess）组合：只读时一开始就以只读的界面创建，与表格相同；隐藏的菜单在 doc-ui-config.ts，命令守卫在 doc-entry-guards.ts（S5）。
// 影响数据的配置：版式 MODERN 由加载时的规范保证（S6）；图片限四种格式，由图片输入把关（插入在 P4）；不配置 objectPermissionTypes。
// 这个文件只引用文字文档与共用的包，内部 API 只经不连带表格的出口（internal-api/common.ts）：文字文档的分块不带表格的包
import type { DocumentProfile, ProfileResourceName } from '@nerve-office/contracts'
import type { EditorAccess } from '../editor-access.ts'
import type { PluginEntry, ProfilePluginGroup } from './plugin-entry.ts'
import { UniverDocsPlugin } from '@univerjs/docs'
import { UniverDocsDrawingPlugin } from '@univerjs/docs-drawing'
import { UniverDocsDrawingUIPlugin } from '@univerjs/docs-drawing-ui'
import { UniverDocsFindReplacePlugin } from '@univerjs/docs-find-replace'
import { UniverDocsHyperLinkPlugin } from '@univerjs/docs-hyper-link'
import { UniverDocsHyperLinkUIPlugin } from '@univerjs/docs-hyper-link-ui'
import { UniverDocsUIPlugin } from '@univerjs/docs-ui'
import { UniverDrawingPlugin } from '@univerjs/drawing'
import { UniverDrawingUIPlugin } from '@univerjs/drawing-ui'
import { UniverRenderEnginePlugin } from '@univerjs/engine-render'
import { UniverFindReplacePlugin } from '@univerjs/find-replace'
import { UniverUIPlugin } from '@univerjs/ui'
import { memoryLocalStorageOverride } from '../internal-api/common.ts'
import { docMenuConfig } from './doc-ui-config.ts'
import { pluginEntry } from './plugin-entry.ts'

/** 插件档案的标识与版本，写进平台的元数据（00 号计划书 §8.1）；是 contracts 登记的档案之一 */
export const DOC_PROFILE_ID = 'doc@1' satisfies DocumentProfile

export interface DocProfileContext {
  /** 编辑器挂载的容器 */
  readonly container: HTMLElement
  /** 这次以什么方式打开：只影响界面的配置，不影响数据（插件、顺序、影响数据的配置与资源两种方式相同） */
  readonly access: EditorAccess
  /** 本实例持有的两个图片服务（images/platform-image-io.ts），在 drawing 插件注册时替换 */
  readonly imageOverride?: NonNullable<ConstructorParameters<typeof UniverDrawingPlugin>[0]>['override']
}

/** 文字文档档案的一组插件：资源名取 doc@1 的白名单 */
export type DocPluginGroup = ProfilePluginGroup<DocProfileContext, ProfileResourceName<typeof DOC_PROFILE_ID>>

type UIConfig = ConstructorParameters<typeof UniverUIPlugin>[0]

/**
 * 界面插件的配置：挂到给定的容器，隐藏本期不提供与过渡期的菜单项（doc-ui-config.ts，两种方式相同），
 * SDK 的偏好只留在内存里（memoryLocalStorageOverride，与表格相同）。只读时另外关掉工具栏与右键菜单（整体关掉，与表格相同）
 */
function uiConfig(container: HTMLElement, access: EditorAccess): UIConfig {
  const override = memoryLocalStorageOverride()
  const menu = docMenuConfig()
  return access === 'read' ? { container, menu, override, toolbar: false, contextMenu: false } : { container, menu, override }
}

export const DOC_PLUGIN_GROUPS: readonly DocPluginGroup[] = [
  {
    // 与官方 UniverDocsCorePreset 相同，但不注册 UniverNetworkPlugin 与公式引擎。docs 插件登记 Word 元数据透传的两项（平时为空）
    // 与文档的对象权限；不声明 SHEET_AuthzIoMockService_PLUGIN：身份替换之后本地授权服务不再构造，它注册的这项资源随之消失（ADR-009）
    id: 'core',
    resources: ['DOC_WORD_STYLES_PLUGIN', 'DOC_NOTE_PLUGIN', 'DOC_OBJECT_PERMISSION_PLUGIN'],
    plugins: ({ container, access }) => [
      pluginEntry(UniverDocsPlugin),
      pluginEntry(UniverRenderEnginePlugin),
      pluginEntry(UniverUIPlugin, uiConfig(container, access)),
      // toc：只读的大纲侧栏（按标题导航，不写内容）。“目录”由它提供，不注册往正文里写区间的目录块（插件档案 v1 §2）
      pluginEntry(UniverDocsUIPlugin, { toc: true }),
    ],
  },
  {
    // 图片同时存在正文的 drawings 与这项资源里，服务端交叉核对两者一致（M6-P1）
    id: 'drawing',
    resources: ['DOC_DRAWING_PLUGIN'],
    plugins: ({ imageOverride }) => [
      pluginEntry(UniverDrawingPlugin, imageOverride === undefined ? undefined : { override: imageOverride }),
      pluginEntry(UniverDrawingUIPlugin),
      pluginEntry(UniverDocsDrawingPlugin),
      pluginEntry(UniverDocsDrawingUIPlugin),
    ],
  },
  {
    // 链接同时存在正文的 customRanges 与这项资源里，加载时以资源里的地址为准；服务端交叉核对两者一致（M6-P1）。地址规范在 P4
    id: 'hyperlink',
    resources: ['DOC_HYPER_LINK_PLUGIN'],
    plugins: () => [pluginEntry(UniverDocsHyperLinkPlugin), pluginEntry(UniverDocsHyperLinkUIPlugin)],
  },
  {
    id: 'find-replace',
    resources: [],
    plugins: () => [pluginEntry(UniverFindReplacePlugin), pluginEntry(UniverDocsFindReplacePlugin)],
  },
]

/** 按注册顺序展开的全部插件 */
export function docPluginEntries(context: DocProfileContext): PluginEntry[] {
  return DOC_PLUGIN_GROUPS.flatMap(group => group.plugins(context))
}

/** 档案声明的资源名（按名称排序）：快照的 resources 只应该有这些（等于 contracts 的白名单，单元测试核对） */
export function declaredDocResources(): string[] {
  return [...new Set<string>(DOC_PLUGIN_GROUPS.flatMap(group => group.resources))].sort()
}

/**
 * 变更检测的排除名单（插件档案 v1 §5.3）：类型声明为 MUTATION、实际只清除界面上的图片变换框（1.0.1 的 docs-drawing-ui，参数是
 * unitId 的数组，不排除就按本文档的修改计数）。随 SDK 版本维护，由“打开不变脏”与“代表性的修改变脏”的 E2E 回归
 */
export const DOC_CHANGE_DETECTION_EXCLUDED_MUTATIONS: readonly string[] = ['doc.operation.clear-drawing-transformer']
