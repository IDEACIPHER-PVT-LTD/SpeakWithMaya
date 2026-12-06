import { Global, Module } from '@nestjs/common';
import { PlanCatalogService } from './plan-catalog.service.js';

/** Global so payments, auth, sessions and live can all read prices and hint packs. */
@Global()
@Module({
  providers: [PlanCatalogService],
  exports: [PlanCatalogService],
})
export class BillingModule {}
