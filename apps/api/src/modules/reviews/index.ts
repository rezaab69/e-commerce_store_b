// The public interface of the reviews module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export type { ProductRating, ReviewRecord } from './application/ports.ts';
export { type ReviewableItem, Reviews } from './application/reviews.ts';
export { RequestReviewsProcessor } from './interface/review-requests.processor.ts';
export { ReviewsModule, ReviewsWorkerModule } from './reviews.module.ts';
export { REVIEW_REQUESTS_SCHEDULE } from './reviews.tokens.ts';
