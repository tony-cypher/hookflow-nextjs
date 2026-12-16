import type { Delivery } from './api';
import { formatDateTime } from './format';

export function deliveryStatus(delivery: Omit<Delivery, 'id' | 'destination'>): string {
  const { status, attemptCount, nextAttemptAt, statusCode, error } = delivery;
  const reason = statusCode === null ? error : `Answered with HTTP ${statusCode}`;
  const because = reason ? ` ${reason}.` : '';
  switch (status) {
    case 'pending':
      return 'Waiting to be sent';
    case 'delivering':
      return `Sending, attempt ${attemptCount}`;
    case 'delivered':
      return attemptCount > 1 ? `Delivered on attempt ${attemptCount}` : 'Delivered';
    case 'retrying': {
      const next = nextAttemptAt ? ` Next try: ${formatDateTime(nextAttemptAt)}.` : '';
      return `Attempt ${attemptCount} failed.${because}${next}`;
    }
    case 'dead':
      return `Gave up after attempt ${attemptCount}.${because}`;
  }
}
