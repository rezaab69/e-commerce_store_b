// The public interface of the notifications module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export {
  EmailLogCleanupProcessor,
  EmailLogCleanupScheduleProcessor,
  NotificationProcessor,
  ReturnedEmailProcessor,
  SenderLookProcessor,
  SignInCodeEmailProcessor,
} from './interface/email-jobs.processor.ts';
export { AbandonedCheckoutsSubscriber } from './interface/abandoned-checkouts.subscriber.ts';
export { ContactMessagesSubscriber } from './interface/contact-messages.subscriber.ts';
export { OrderEmailsSubscriber } from './interface/order-emails.subscriber.ts';
export { NotificationsModule, NotificationsWorkerModule } from './notifications.module.ts';
export { DraftOrdersSubscriber } from './interface/draft-orders.subscriber.ts';
export { LowStockSubscriber } from './interface/low-stock.subscriber.ts';
export { ReviewRequestsSubscriber } from './interface/review-requests.subscriber.ts';
