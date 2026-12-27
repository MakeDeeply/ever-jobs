import { Module } from '@nestjs/common';
import { NavierMaritimeService } from './naviermaritime.service';

@Module({
  providers: [NavierMaritimeService],
  exports: [NavierMaritimeService],
})
export class NavierMaritimeModule {}
