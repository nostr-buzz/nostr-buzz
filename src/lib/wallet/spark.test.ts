import { expect, it } from 'vitest';

import { directTransferOutcome } from './spark';

it('calls a direct Spark payment paid as soon as the sender is committed', () => {
  // The status right after sending, before the recipient's wallet has claimed it.
  expect(directTransferOutcome('TRANSFER_STATUS_SENDER_KEY_TWEAKED')).toBe('paid');
  expect(directTransferOutcome('TRANSFER_STATUS_RECEIVER_KEY_TWEAKED')).toBe('paid');
  expect(directTransferOutcome('TRANSFER_STATUS_COMPLETED')).toBe('paid');
});

it('leaves a direct Spark payment open until the sender is committed', () => {
  expect(directTransferOutcome('TRANSFER_STATUS_SENDER_INITIATED')).toBe('pending');
  expect(directTransferOutcome('TRANSFER_STATUS_SENDER_KEY_TWEAK_PENDING')).toBe('pending');
  expect(directTransferOutcome(undefined)).toBe('pending');
  expect(directTransferOutcome('A_STATUS_FROM_A_LATER_SDK')).toBe('pending');
});

it('fails a direct Spark payment that came back', () => {
  expect(directTransferOutcome('TRANSFER_STATUS_RETURNED')).toBe('failed');
  expect(directTransferOutcome('TRANSFER_STATUS_EXPIRED')).toBe('failed');
});
