import type WebSocket from 'ws';

export interface ActiveConnection {
  socket: WebSocket;
  roomCode: string;
  participantId: string;
  displayName: string;
  role: 'owner' | 'member';
  joinedAt: string;
}

/**
 * In-memory WebSocket presence. No database or room-service dependencies so it
 * can be used by both REST projections and realtime handlers without cycles.
 */
export class PresenceRegistry {
  private readonly rooms = new Map<string, Map<string, Set<ActiveConnection>>>();

  add(connection: ActiveConnection): { first: boolean } {
    let participants = this.rooms.get(connection.roomCode);
    if (!participants) {
      participants = new Map();
      this.rooms.set(connection.roomCode, participants);
    }
    let connections = participants.get(connection.participantId);
    if (!connections) {
      connections = new Set();
      participants.set(connection.participantId, connections);
    }
    const first = connections.size === 0;
    connections.add(connection);
    return { first };
  }

  remove(connection: ActiveConnection): { last: boolean } {
    const participants = this.rooms.get(connection.roomCode);
    const connections = participants?.get(connection.participantId);
    if (!participants || !connections) {
      return { last: false };
    }
    connections.delete(connection);
    if (connections.size === 0) {
      participants.delete(connection.participantId);
      if (participants.size === 0) {
        this.rooms.delete(connection.roomCode);
      }
      return { last: true };
    }
    return { last: false };
  }

  isOnline(roomCode: string, participantId: string): boolean {
    return (this.rooms.get(roomCode)?.get(participantId)?.size ?? 0) > 0;
  }

  countParticipant(roomCode: string, participantId: string): number {
    return this.rooms.get(roomCode)?.get(participantId)?.size ?? 0;
  }

  countRoom(roomCode: string): number {
    let count = 0;
    for (const connections of this.rooms.get(roomCode)?.values() ?? []) {
      count += connections.size;
    }
    return count;
  }

  connectionsForRoom(roomCode: string): ActiveConnection[] {
    const result: ActiveConnection[] = [];
    for (const connections of this.rooms.get(roomCode)?.values() ?? []) {
      result.push(...connections);
    }
    return result;
  }

  connectionsForParticipant(roomCode: string, participantId: string): ActiveConnection[] {
    return [...(this.rooms.get(roomCode)?.get(participantId) ?? [])];
  }

  closeParticipant(
    roomCode: string,
    participantId: string,
    code: number,
    reason: string,
  ): void {
    for (const connection of this.connectionsForParticipant(roomCode, participantId)) {
      try {
        connection.socket.close(code, reason);
      } catch {
        connection.socket.terminate();
      }
    }
  }

  closeRoom(roomCode: string, code: number, reason: string): void {
    for (const connection of this.connectionsForRoom(roomCode)) {
      try {
        connection.socket.close(code, reason);
      } catch {
        connection.socket.terminate();
      }
    }
  }
}

export const presence = new PresenceRegistry();
