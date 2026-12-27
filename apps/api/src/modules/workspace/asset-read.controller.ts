import type { ReadableAssetsQuery, ReadableAssetsResponse } from '@nerve-office/contracts'
import type { Principal } from '../auth/index.ts'
import type { AssetReadResult } from './asset-reading.service.ts'
import { assetReadTargetSchema, readableAssetsQuerySchema } from '@nerve-office/contracts'
import { Controller, Get, Param, Query, UseInterceptors } from '@nestjs/common'
import { BackgroundRequest } from '../../shared/background-request.ts'
import { CurrentPrincipal } from '../auth/index.ts'
import { accessActorOf } from '../documents/index.ts'
import { AssetReadingService } from './asset-reading.service.ts'
import { AssetResponseInterceptor } from './asset-response.interceptor.ts'

@Controller('assets')
export class AssetReadController {
  constructor(private readonly images: AssetReadingService) {}

  /** 只说还能读哪些，不给图片（M6-P5，DEF-088）；写在按标识读取的前面，“readable”不当作标识 */
  @Get('readable')
  @BackgroundRequest()
  async readable(@CurrentPrincipal() principal: Principal, @Query({ schema: readableAssetsQuerySchema }) query: ReadableAssetsQuery): Promise<ReadableAssetsResponse> {
    return { readable: await this.images.readable(accessActorOf(principal), query.ids) }
  }

  @Get(':assetId')
  @BackgroundRequest()
  @UseInterceptors(AssetResponseInterceptor)
  async read(@CurrentPrincipal() principal: Principal, @Param('assetId', { schema: assetReadTargetSchema }) assetId: string): Promise<AssetReadResult> {
    return this.images.read(accessActorOf(principal), assetId)
  }
}
