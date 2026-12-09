import { pool } from '../db.js';
import { mapMessage, type Actor, type MessageDto } from './roomService.js';

interface MessageRow {
  id: number;
  participant_id: string;
  display_name: string;
  text: string;
  created_at: Date;
  client_message_id: string | null;
}

/**
 * Persists a chat message. A repeated `client_message_id` from the same
 * participant returns the already stored message instead of creating a copy.
 */
export async function saveChatMessage(
  actor: Actor,
  text: string,
  clientMessageId: string,
): Promise<MessageDto> {
  const inserted = await pool.query<MessageRow>(
    `INSERT INTO messages (room_id, participant_id, text, client_message_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (participant_id, client_message_id)
       WHERE client_message_id IS NOT NULL
     DO NOTHING
     RETURNING id, participant_id, text, created_at, client_message_id`,
    [actor.roomId, actor.participantId, text, clientMessageId],
  );

  const row = inserted.rows[0];
  if (row) {
    return {
      ...mapMessage({ ...row, display_name: actor.displayName }, actor.roomCode),
    };
  }

  const existing = await pool.query<MessageRow>(
    `SELECT m.id, m.participant_id, p.display_name, m.text, m.created_at,
            m.client_message_id
     FROM messages m
     JOIN participants p ON p.id = m.participant_id
     WHERE m.participant_id = $1 AND m.client_message_id = $2`,
    [actor.participantId, clientMessageId],
  );
  const existingRow = existing.rows[0];
  if (!existingRow) {
    // Should not happen: the conflict must refer to an existing row.
    throw new Error('Failed to persist chat message');
  }
  return mapMessage(existingRow, actor.roomCode);
}
