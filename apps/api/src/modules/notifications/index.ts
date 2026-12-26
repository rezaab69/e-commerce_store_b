// The public interface of the notifications module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export {
  EmailLogCleanupProcessor,
  EmailLogCleanupScheduleProcessor,
  NotificationProcessor,
  ReturnedEmailProcessor,
  SignInCodeEmailProcessor,
} from './interface/email-jobs.processor.ts';
export { ContactMessagesSubscriber } from './interface/contact-messages.subscriber.ts';
export { OrderEmailsSubscriber } from './interface/order-emails.subscriber.ts';
export { NotificationsModule, NotificationsWorkerModule } from './notifications.module.ts';
