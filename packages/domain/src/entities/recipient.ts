import type { RecipientId } from '../types/ids.js';

export interface Recipient {
  id: RecipientId;
  displayName: string;
  email: string;
  /** Optional Owner-managed phone, stored as entered. Matching uses `phoneNormalized`. */
  phone?: string;
  /** Canonical E.164 phone used for Messages Intelligence matching. */
  phoneNormalized?: string;
  relationshipLabel?: string;
  active: boolean;
  reminderPreferences?: {
    emailEnabled?: boolean;
  };
  assignmentCategories?: string[];
}
