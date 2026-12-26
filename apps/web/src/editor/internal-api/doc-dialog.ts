// 平台自己的对话框（M6-P4 S3 spec §3，链接的表单用）：画在 SDK 的对话框里，直接用它的对话框服务，不经 Facade 的 openDialog。SDK 把开着的对话框放在
// 同一份清单里（ui 1.0.1 的 DesktopDialogService），有两处会与别的对话框（查找面板）互相弄坏（UR-066）：
// - open() 遇到新的 id 时就地加进清单，再发出同一个数组；画对话框的组件按引用判断变没变，清单里已经有别的时就不重画。以同一个 id 再打开一次，
//   走的是交出新数组的那一支；
// - open() 交回的 dispose 清空整份清单，Facade 把 Esc 与 × 也接到它上面。查找面板跟着消失，自己又不知道关了，之后再也打不开。这里只用 close(id)，
//   只关自己
import type { Univer } from '@univerjs/core'
import type { IDialogPartMethodOptions } from '@univerjs/ui'
import { generateRandomId } from '@univerjs/core'
import { IDialogService } from '@univerjs/ui'
import { injectorOf } from './injector.ts'

export interface DocDialogOptions {
  readonly id: string
  readonly title: string
  /** 登记在组件管理里的名字，与交给它的属性 */
  readonly component: { readonly name: string, readonly props: object }
  readonly width: number
}

/** 打开；交回关上它的函数。按 Esc、点 × 关上；点到外面不关，填了一半的内容不能就这么没了 */
export function openDocDialog(univer: Univer, { id, title, component, width }: DocDialogOptions): () => void {
  const service = injectorOf(univer).get(IDialogService)
  const close = (): void => service.close(id)
  // key 由画对话框的组件取走：每次都不同，表单从头填起
  const children = { key: generateRandomId(6), label: { name: component.name, props: component.props } } as IDialogPartMethodOptions['children']
  const options: IDialogPartMethodOptions = { id, title: { title }, children, width, maskClosable: false, onClose: close }
  service.open(options)
  service.open(options)
  return close
}
