import { describe, expect, it } from 'vitest';
import {
  decideMessagesIntake,
  isMessagesOtpOrFinancial,
  normalizeMessagesPhoneNumber,
  recognizeProfessionalMessage,
} from '../src/index.js';

const contacts = [
  {
    displayName: 'Pat Tenant',
    phoneNormalized: '+15555550100',
    relationshipLabel: 'tenant',
  },
  {
    displayName: 'Alex Family',
    phoneNormalized: '+15555550199',
    relationshipLabel: 'family',
  },
];

describe('Messages Intelligence phone matching and privacy filters', () => {
  it('normalizes NANP numbers to E.164', () => {
    expect(normalizeMessagesPhoneNumber('(555) 555-0100')).toBe('+15555550100');
    expect(normalizeMessagesPhoneNumber('15555550100')).toBe('+15555550100');
    expect(normalizeMessagesPhoneNumber('+15555550100')).toBe('+15555550100');
    expect(normalizeMessagesPhoneNumber('Ada')).toBeNull();
  });

  it('excludes OTP and financial alerts before persistence', () => {
    expect(isMessagesOtpOrFinancial('Your verification code is 482910')).toBe(true);
    expect(isMessagesOtpOrFinancial('Fraud alert: $450.00 charged to card ending 1234')).toBe(true);
    expect(isMessagesOtpOrFinancial('Tenant in Unit 304 reports a water leak')).toBe(false);
  });

  it('matches a known professional recipient by phone with no keyword requirement', () => {
    const result = recognizeProfessionalMessage({
      senderLabel: 'Pat Tenant',
      senderPhone: '555-555-0100',
      text: 'Can you call me tomorrow',
      contacts,
    });
    expect(result.professional).toBe(true);
    expect(result.category).toBe('tenants');
    expect(result.reasonCodes).toContain('recipient_match');
  });

  it('excludes known personal communications', () => {
    const decision = decideMessagesIntake({
      senderLabel: 'Alex Family',
      senderPhone: '+15555550199',
      text: 'Dinner at 6?',
      contacts,
    });
    expect(decision.persist).toBe(false);
    expect(decision.exclusionReason).toBe('known_personal');
  });

  it('surfaces unknown senders only when professional or urgency keywords match', () => {
    const professional = decideMessagesIntake({
      senderLabel: 'Unknown',
      senderPhone: '+15555550111',
      text: 'Tenant in Unit 304 reports a water leak',
      contacts,
    });
    expect(professional.persist).toBe(true);
    expect(professional.recognition.attentionLevel).toBe('relevant');

    const personal = decideMessagesIntake({
      senderLabel: 'Unknown',
      senderPhone: '+15555550112',
      text: 'Dinner at 6?',
      contacts,
    });
    expect(personal.persist).toBe(false);
    expect(personal.exclusionReason).toBe('not_professional');
  });
});
