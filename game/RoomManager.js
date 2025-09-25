import { v4 as uuidv4 } from 'uuid';

/**
 * Manages game rooms and player states
 */
export class RoomManager {
  constructor(redisClient = null) {
    this.redisClient = redisClient;
    this.rooms = new Map(); // In-memory fallback
  }

  /**
   * Creates a new game room
   * @param {Object} creator - The player creating the room
   * @returns {string} Room code
   */
  async createRoom(creator) {
    console.log('RoomManager.createRoom called with:', creator);
    const roomCode = this.generateRoomCode();
    console.log('Generated room code:', roomCode);
    
    // Mark the creator as host
    const hostPlayer = {
      ...creator,
      isHost: true
    };
    
    const room = {
      code: roomCode,
      players: [hostPlayer],
      hostId: creator.id,
      gameState: 'waiting', // waiting, playing, finished
      createdAt: new Date(),
      currentQuestion: null,
      gameSettings: {
        maxPlayers: 10,
        questionsPerGame: 10,
        timePerQuestion: 30000 // 30 seconds
      }
    };

    console.log('Room object created:', room);

    try {
      if (this.redisClient && this.redisClient.isOpen) {
        console.log('Saving to Redis...');
        await this.redisClient.setEx(`room:${roomCode}`, 3600, JSON.stringify(room));
      } else {
        console.log('Saving to memory...');
        this.rooms.set(roomCode, room);
      }
    } catch (error) {
      console.log('Redis error, falling back to memory:', error.message);
      this.rooms.set(roomCode, room);
    }

    console.log('Room saved successfully');
    return roomCode;
  }

  /**
   * Joins an existing room
   * @param {string} roomCode 
   * @param {Object} player 
   * @returns {Object} Room data
   */
  async joinRoom(roomCode, player) {
    const room = await this.getRoom(roomCode);
    
    if (!room) {
      throw new Error('Room not found');
    }

    if (room.players.length >= room.gameSettings.maxPlayers) {
      throw new Error('Room is full');
    }

    if (room.gameState === 'playing') {
      throw new Error('Game already in progress');
    }

    // Check if player already in room
    const existingPlayer = room.players.find(p => p.id === player.id);
    if (!existingPlayer) {
      // Mark player as host only if they are the first player and the hostId matches
      const playerToAdd = {
        ...player,
        isHost: player.id === room.hostId
      };
      room.players.push(playerToAdd);
      await this.updateRoom(roomCode, room);
    }

    return room;
  }

  /**
   * Gets room data
   * @param {string} roomCode 
   * @returns {Object|null} Room data
   */
  async getRoom(roomCode) {
    try {
      if (this.redisClient && this.redisClient.isOpen) {
        const roomData = await this.redisClient.get(`room:${roomCode}`);
        return roomData ? JSON.parse(roomData) : null;
      } else {
        return this.rooms.get(roomCode) || null;
      }
    } catch (error) {
      console.log('Redis error in getRoom, using memory:', error.message);
      return this.rooms.get(roomCode) || null;
    }
  }

  /**
   * Updates room data
   * @param {string} roomCode 
   * @param {Object} room 
   */
  async updateRoom(roomCode, room) {
    try {
      if (this.redisClient && this.redisClient.isOpen) {
        await this.redisClient.setEx(`room:${roomCode}`, 3600, JSON.stringify(room));
      } else {
        this.rooms.set(roomCode, room);
      }
    } catch (error) {
      console.log('Redis error in updateRoom, using memory:', error.message);
      this.rooms.set(roomCode, room);
    }
  }

  /**
   * Removes a player from a room
   * @param {string} roomCode 
   * @param {string} playerId 
   */
  async removePlayer(roomCode, playerId) {
    const room = await this.getRoom(roomCode);
    if (room) {
      room.players = room.players.filter(p => p.id !== playerId);
      
      if (room.players.length === 0) {
        // Delete empty room
        if (this.redisClient) {
          await this.redisClient.del(`room:${roomCode}`);
        } else {
          this.rooms.delete(roomCode);
        }
      } else {
        await this.updateRoom(roomCode, room);
      }
    }
  }

  /**
   * Updates player score
   * @param {string} roomCode 
   * @param {string} playerId 
   * @param {number} newScore 
   */
  async updatePlayerScore(roomCode, playerId, newScore) {
    const room = await this.getRoom(roomCode);
    if (room) {
      const player = room.players.find(p => p.id === playerId);
      if (player) {
        player.score = newScore;
        await this.updateRoom(roomCode, room);
      }
    }
    return room;
  }

  /**
   * Generates a unique 4-character room code
   * @returns {string} Room code
   */
  generateRoomCode() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let result = '';
    for (let i = 0; i < 4; i++) {
      result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
  }

  /**
   * Gets leaderboard for a room
   * @param {string} roomCode 
   * @returns {Array} Sorted players by score
   */
  async getLeaderboard(roomCode) {
    const room = await this.getRoom(roomCode);
    if (!room) return [];
    
    return room.players
      .sort((a, b) => b.score - a.score)
      .map((player, index) => ({
        ...player,
        position: index + 1
      }));
  }
}