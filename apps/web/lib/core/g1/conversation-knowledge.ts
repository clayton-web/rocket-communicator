import { FOLDER_LABELS, loadFolder } from './folders';
import type { InstructionFolder } from './policy';
import type { ConversationV2Instruction } from '../conversation-v2';

/**
 * Lightweight G1 instruction-folder notes for Conversation v2. The three folders are
 * small, so they are passed as reference notes rather than keyword-routed. OL-002
 * learned knowledge can append further items to the same instructions array.
 */
const FOLDERS: readonly InstructionFolder[] = ['rental-services', 'documents', 'administration'];

export function conversationFolderInstructions(): ConversationV2Instruction[] {
  const notes: ConversationV2Instruction[] = [];
  for (const folder of FOLDERS) {
    const text = loadFolder(folder)
      .map((excerpt) => excerpt.text)
      .join('\n')
      .trim();
    if (text.length === 0) continue;
    notes.push({ label: FOLDER_LABELS[folder], text });
  }
  return notes;
}
