import { Module } from '@nestjs/common';
import { PayHereController } from './payhere.controller.js';
import { BillingController } from './billing.controller.js';
import { PayHereService } from './payhere.service.js';
import { SubscriptionReconciliationService } from './subscription-reconciliation.service.js';
import { AuthModule } from '../auth/auth.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { EmailModule } from '../email/email.module.js';
import { InvoicesController } from '../email/invoices.controller.js';

@Module({
  imports: [AuthModule, NotificationsModule, EmailModule],
  controllers: [PayHereController, BillingController, InvoicesController],
  providers: [PayHereService, SubscriptionReconciliationService],
  exports: [PayHereService, SubscriptionReconciliationService],
})
export class PayHereModule {}
