// 文字文档查找的结果回来得晚（M6-P5，DEF-106，UR-082）：查找框停下输入 500 毫秒才把要找的字交出去，搜完就把正文的选区改成第一处、画面也滚
// 过去，不看这段时间里用户有没有点进正文；接着打的字换掉的是找到的词，不是写在点的地方。
// SDK 自己在正文改动之后重新匹配时，想只更新个数与高亮（moveToNextMatch 的 noFocus），漏了两种：结果晚到；光标后面没有要找的词了，往后找
// 不到、退回第一处的那一次（ignoreSelection），改掉最后一处之后停一下就会碰到。这里补上：搜完、重新匹配时用户已经在正文里，SDK 自己挪的
// 都只标出来。用户按“下一处”“上一处”带着 loop，照旧跳过去；从面板上逐个替换时焦点不在正文里，同样照旧。
// 提供者由 docs-find-replace 在 SDK 的“稳定”阶段才登记（DocsFindReplaceController），所以在登记的那一刻包一层；已经登记的也包上。
// 每搜一次，提供者新建一份模型，包的是那一份
import type { IDisposable, Univer } from '@univerjs/core'
import type { FindModel, IFindReplaceProvider } from '@univerjs/find-replace'
import { toDisposable } from '@univerjs/core'
import { IFindReplaceService } from '@univerjs/find-replace'
import { injectorOf } from './injector.ts'

function keepCaret(model: FindModel, inBody: () => boolean): FindModel {
  const move = model.moveToNextMatch.bind(model)
  model.moveToNextMatch = params => move(params?.loop === undefined && inBody() ? { ...params, noFocus: true } : params)
  return model
}

/** 搜完、正文改动之后重新匹配时，inBody() 为真就只更新个数与高亮，不动选区、不滚动画面。交回的 dispose 还原 */
export function keepCaretOnLateFind(univer: Univer, inBody: () => boolean): IDisposable {
  const service = injectorOf(univer).get(IFindReplaceService)
  const restores: (() => void)[] = []
  const wrap = (provider: IFindReplaceProvider): void => {
    const find = provider.find.bind(provider)
    provider.find = async query => (await find(query)).map(model => keepCaret(model, inBody))
    restores.push(() => {
      provider.find = find
    })
  }
  for (const provider of service.getProviders())
    wrap(provider)
  const register = service.registerFindReplaceProvider.bind(service)
  service.registerFindReplaceProvider = (provider) => {
    wrap(provider)
    return register(provider)
  }
  return toDisposable(() => {
    service.registerFindReplaceProvider = register
    for (const restore of restores)
      restore()
  })
}
