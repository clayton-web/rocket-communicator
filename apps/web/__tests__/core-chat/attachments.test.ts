import { describe, expect, it } from 'vitest';
import { attachmentPickError } from '@/lib/core-chat/attachments';

describe('desktop attachment picker', () => {
  it('accepts a photo or PDF within the size limit and refuses other files', () => {
    const photo = new File([new Uint8Array(12)], 'room.jpg', { type: 'image/jpeg' });
    const pdf = new File([new Uint8Array(12)], 'lease.pdf', { type: 'application/pdf' });
    const text = new File([new Uint8Array(12)], 'notes.txt', { type: 'text/plain' });
    const huge = new File([new Uint8Array(4 * 1024 * 1024 + 1)], 'big.jpg', { type: 'image/jpeg' });
    expect(attachmentPickError(photo)).toBeNull();
    expect(attachmentPickError(pdf)).toBeNull();
    expect(attachmentPickError(text)).toBe('Attach a photo or a PDF.');
    expect(attachmentPickError(huge)).toBe('Each file must be 4 MB or smaller.');
  });
});
