import type { DocProfileContext } from './doc-profile.ts'
import type { PluginEntry } from './plugin-entry.ts'
import { DOCUMENT_PROFILE_OF, profileResourceNames } from '@nerve-office/contracts'
import { CommandType } from '@univerjs/core'
import { UniverDocsLayoutWorkerPlugin } from '@univerjs/docs'
import { ClearDocDrawingTransformerOperation, UniverDocsDrawingMobileUIPlugin } from '@univerjs/docs-drawing-ui'
import { UniverDocsHyperLinkMobileUIPlugin } from '@univerjs/docs-hyper-link-ui'
import { UniverDocsMobileUIPlugin } from '@univerjs/docs-ui'
import { UniverMobileUIPlugin } from '@univerjs/ui'
import { describe, expect, it } from 'vitest'
import { memoryLocalStorageOverride } from '../internal-api/common.ts'
import { declaredDocResources, DOC_CHANGE_DETECTION_EXCLUDED_MUTATIONS, DOC_PLUGIN_GROUPS, DOC_PROFILE_ID, docPluginEntries } from './doc-profile.ts'
import { docMenuConfig } from './doc-ui-config.ts'

const container = document.createElement('div')

function names(entries: readonly PluginEntry[]): string[] {
  return entries.map(entry => entry.plugin.pluginName)
}

function configOf(entries: readonly PluginEntry[], pluginName: string): unknown {
  const entry = entries.find(candidate => candidate.plugin.pluginName === pluginName)
  if (entry === undefined)
    throw new Error(`档案里没有 ${pluginName}`)
  return entry.config
}

/** 除了这几项，别的插件都不带配置 */
function otherConfigured(entries: readonly PluginEntry[], configured: readonly string[]): string[] {
  return entries.filter(entry => !configured.includes(entry.plugin.pluginName) && entry.config !== undefined).map(entry => entry.plugin.pluginName)
}

describe('插件档案 doc@1：注册顺序（插件档案 v1 §2）', () => {
  const entries = docPluginEntries({ container, access: 'edit' })

  it('按组注册，组内与组间的顺序照插件档案', () => {
    expect(DOC_PROFILE_ID).toBe('doc@1')
    expect(DOC_PROFILE_ID).toBe(DOCUMENT_PROFILE_OF.doc)
    expect(DOC_PLUGIN_GROUPS.map(group => group.id)).toEqual(['core', 'drawing', 'hyperlink', 'find-replace'])
    expect(names(entries)).toEqual([
      // core：Docs、RenderEngine、UI、DocsUI
      'DOCS_PLUGIN',
      'UNIVER_RENDER_ENGINE_PLUGIN',
      'UNIVER_UI_PLUGIN',
      'DOC_UI_PLUGIN',
      // drawing：Drawing、DrawingUI、DocsDrawing、DocsDrawingUI
      'UNIVER_DRAWING_PLUGIN',
      'UNIVER_DRAWING_UI_PLUGIN',
      'DOC_DRAWING_PLUGIN',
      'DOC_DRAWING_UI_PLUGIN',
      // hyperlink：DocsHyperLink、DocsHyperLinkUI
      'DOC_HYPER_LINK_PLUGIN',
      'DOC_HYPER_LINK_UI_PLUGIN',
      // find-replace：FindReplace、DocsFindReplace
      'UNIVER_FIND_REPLACE_PLUGIN',
      'DOCS_FIND_REPLACE_PLUGIN',
    ])
  })

  it('不注册公式引擎、目录块、排版 Worker、网络、遥测、评论与表格的插件，也不注册移动端的插件（移动端与桌面同名，按类核对）', () => {
    expect(names(entries).filter(name => /FORMULA|TOC|LAYOUT|NETWORK|TELEMETRY|COMMENT|WATERMARK|SHEET|RPC|ACTION_RECORDER|SLIDE/i.test(name))).toEqual([])
    expect(new Set(names(entries)).size).toBe(entries.length)
    const plugins = entries.map(entry => entry.plugin)
    for (const excluded of [UniverDocsLayoutWorkerPlugin, UniverMobileUIPlugin, UniverDocsMobileUIPlugin, UniverDocsDrawingMobileUIPlugin, UniverDocsHyperLinkMobileUIPlugin])
      expect(plugins).not.toContain(excluded)
  })

  it('只读时注册的插件与顺序相同：打开方式只影响界面的配置', () => {
    expect(docPluginEntries({ container, access: 'read' }).map(entry => entry.plugin)).toEqual(entries.map(entry => entry.plugin))
  })
})

describe('插件档案 doc@1：界面的配置按打开方式（插件档案 v1 §2、§5.2）', () => {
  it('能编辑：界面插件挂到给定的容器、隐藏不提供的菜单项（doc-ui-config.ts）、偏好只留在内存里，工具栏与右键菜单用默认配置；DocsUI 打开大纲侧栏（toc），别的插件不带配置', () => {
    const entries = docPluginEntries({ container, access: 'edit' })
    expect(configOf(entries, 'UNIVER_UI_PLUGIN')).toStrictEqual({ container, menu: docMenuConfig(), override: memoryLocalStorageOverride() })
    expect(configOf(entries, 'DOC_UI_PLUGIN')).toStrictEqual({ toc: true })
    expect(otherConfigured(entries, ['UNIVER_UI_PLUGIN', 'DOC_UI_PLUGIN'])).toEqual([])
  })

  it('只读：隐藏的菜单项相同，另外关掉工具栏与右键菜单（与表格相同），大纲侧栏照常', () => {
    const entries = docPluginEntries({ container, access: 'read' })
    expect(configOf(entries, 'UNIVER_UI_PLUGIN')).toStrictEqual({ container, menu: docMenuConfig(), override: memoryLocalStorageOverride(), toolbar: false, contextMenu: false })
    expect(configOf(entries, 'DOC_UI_PLUGIN')).toStrictEqual({ toc: true })
    expect(otherConfigured(entries, ['UNIVER_UI_PLUGIN', 'DOC_UI_PLUGIN'])).toEqual([])
  })

  it.each(['edit', 'read'] as const)('图片服务的替换（access = %s）：本实例的两个图片服务交给 Drawing；没给时 Drawing 不带配置', (access) => {
    const imageOverride = [] as unknown as NonNullable<DocProfileContext['imageOverride']>
    expect(configOf(docPluginEntries({ container, access, imageOverride }), 'UNIVER_DRAWING_PLUGIN')).toStrictEqual({ override: imageOverride })
    expect(configOf(docPluginEntries({ container, access }), 'UNIVER_DRAWING_PLUGIN')).toBeUndefined()
  })
})

describe('插件档案 doc@1：声明的资源（插件档案 v1 §2、§3）', () => {
  it('各组声明的资源', () => {
    expect(Object.fromEntries(DOC_PLUGIN_GROUPS.map(group => [group.id, [...group.resources].sort()]))).toEqual({
      'core': ['DOC_NOTE_PLUGIN', 'DOC_OBJECT_PERMISSION_PLUGIN', 'DOC_WORD_STYLES_PLUGIN'],
      'drawing': ['DOC_DRAWING_PLUGIN'],
      'hyperlink': ['DOC_HYPER_LINK_PLUGIN'],
      'find-replace': [],
    })
  })

  it('合起来等于 contracts 的 doc@1 白名单，按名称排序，一项只由一组声明，没有本地授权服务的资源', () => {
    const declared = declaredDocResources()
    expect(declared).toEqual(profileResourceNames(DOC_PROFILE_ID))
    expect(declared).toEqual([...declared].sort())
    expect(declared).not.toContain('SHEET_AuthzIoMockService_PLUGIN')
    const all = DOC_PLUGIN_GROUPS.flatMap(group => group.resources)
    expect(new Set(all).size).toBe(all.length)
  })
})

describe('文字文档的变更检测排除名单（插件档案 v1 §5.3）', () => {
  it('只有清除图片变换框的那一条：1.0.1 的 docs-drawing-ui 里确有这个 id，注册为 MUTATION', () => {
    expect(DOC_CHANGE_DETECTION_EXCLUDED_MUTATIONS).toEqual(['doc.operation.clear-drawing-transformer'])
    expect(ClearDocDrawingTransformerOperation.id).toBe('doc.operation.clear-drawing-transformer')
    expect(ClearDocDrawingTransformerOperation.type).toBe(CommandType.MUTATION)
  })
})
