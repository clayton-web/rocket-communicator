import { jsonErrorResponseWithDetails } from '@/lib/http/errors';
import { canonicalizeInterpretationInstant } from '@/lib/interpretation/validate';
import type { NextResponse } from 'next/server';
import type { components } from '@aicaa/contracts/schema';

type ErrorResponse = components['schemas']['ErrorResponse'];

const MAX_SOURCE_OCCURRENCE_ID = 128;
const MAX_SELECTED_TEXT_BYTES = 8_192;
const MAX_SENDER_LABEL = 256;
const MAX_SENDER_PHONE = 32;
const CONTROL_OR_DEL = /[\u0000-\u001F\u007F]/;

export interface ParsedMessagesIntakeBody {
  sourceOccurrenceId: string;
  selectedText: string;
  observedAt: string;
  senderLabel: string;
  senderPhone: string | null;
}

function has(body: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(body, key);
}

function fail(
  message: string,
  details?: ReadonlyArray<{ field: string; message: string }>,
): { ok: false; response: NextResponse<ErrorResponse> } {
  return {
    ok: false,
    response: jsonErrorResponseWithDetails('VALIDATION_ERROR', message, 400, details),
  };
}

function byteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8');
}

/**
 * Parse automatic Messages Intelligence intake. Clients cannot send sourceKind,
 * organizationId, or interpretation fields. Sender identity is used only for
 * matching and display; the server owns provenance.
 */
export function parseMessagesIntakeBody(
  body: Record<string, unknown>,
):
  | { ok: true; value: ParsedMessagesIntakeBody }
  | { ok: false; response: NextResponse<ErrorResponse> } {
  const allowed = new Set([
    'sourceOccurrenceId',
    'selectedText',
    'observedAt',
    'senderLabel',
    'senderPhone',
  ]);
  const unknownKeys = Object.keys(body).filter((key) => !allowed.has(key));
  if (unknownKeys.length > 0) {
    return fail(
      'Request body contains unsupported fields.',
      unknownKeys.map((field) => ({ field, message: 'Unsupported field.' })),
    );
  }

  if (!has(body, 'sourceOccurrenceId') || typeof body.sourceOccurrenceId !== 'string') {
    return fail('sourceOccurrenceId is required.', [
      { field: 'sourceOccurrenceId', message: 'sourceOccurrenceId is required.' },
    ]);
  }
  const sourceOccurrenceId = body.sourceOccurrenceId;
  if (
    sourceOccurrenceId.length === 0 ||
    sourceOccurrenceId.length > MAX_SOURCE_OCCURRENCE_ID ||
    CONTROL_OR_DEL.test(sourceOccurrenceId)
  ) {
    return fail('sourceOccurrenceId is invalid.', [
      { field: 'sourceOccurrenceId', message: 'sourceOccurrenceId is invalid.' },
    ]);
  }

  if (!has(body, 'selectedText') || typeof body.selectedText !== 'string') {
    return fail('selectedText is required.', [
      { field: 'selectedText', message: 'selectedText is required.' },
    ]);
  }
  const selectedText = body.selectedText;
  if (selectedText.trim().length === 0) {
    return fail('selectedText must not be empty.', [
      { field: 'selectedText', message: 'selectedText must not be empty.' },
    ]);
  }
  if (byteLength(selectedText) > MAX_SELECTED_TEXT_BYTES) {
    return fail(`selectedText must be at most ${MAX_SELECTED_TEXT_BYTES} bytes.`, [
      {
        field: 'selectedText',
        message: `selectedText must be at most ${MAX_SELECTED_TEXT_BYTES} bytes.`,
      },
    ]);
  }

  if (!has(body, 'observedAt') || typeof body.observedAt !== 'string') {
    return fail('observedAt is required.', [
      { field: 'observedAt', message: 'observedAt is required.' },
    ]);
  }
  const observedAt = canonicalizeInterpretationInstant(body.observedAt);
  if (!observedAt.ok) {
    const message =
      observedAt.reason === 'invalid'
        ? 'observedAt must be a valid timestamp.'
        : 'observedAt must be an ISO-8601 timestamp with an explicit UTC offset.';
    return fail(message, [{ field: 'observedAt', message }]);
  }

  if (!has(body, 'senderLabel') || typeof body.senderLabel !== 'string') {
    return fail('senderLabel is required.', [
      { field: 'senderLabel', message: 'senderLabel is required.' },
    ]);
  }
  const senderLabel = body.senderLabel.trim();
  if (
    senderLabel.length === 0 ||
    senderLabel.length > MAX_SENDER_LABEL ||
    CONTROL_OR_DEL.test(senderLabel)
  ) {
    return fail('senderLabel is invalid.', [
      { field: 'senderLabel', message: 'senderLabel is invalid.' },
    ]);
  }

  let senderPhone: string | null = null;
  if (has(body, 'senderPhone') && body.senderPhone != null) {
    if (typeof body.senderPhone !== 'string') {
      return fail('senderPhone must be a string or null.', [
        { field: 'senderPhone', message: 'senderPhone must be a string or null.' },
      ]);
    }
    const trimmed = body.senderPhone.trim();
    if (trimmed.length > MAX_SENDER_PHONE || CONTROL_OR_DEL.test(trimmed)) {
      return fail('senderPhone is invalid.', [
        { field: 'senderPhone', message: 'senderPhone is invalid.' },
      ]);
    }
    senderPhone = trimmed.length > 0 ? trimmed : null;
  }

  return {
    ok: true,
    value: {
      sourceOccurrenceId,
      selectedText,
      observedAt: body.observedAt,
      senderLabel,
      senderPhone,
    },
  };
}
