import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import { createClient } from 'redis';
import { v4 as uuidv4 } from 'uuid';
import { GameManager } from './game/GameManager.js';
import { RoomManager } from './game/RoomManager.js';

const app = express();
const server = createServer(app);
const io = new Server(server, {
  cors: {
    origin: "http://localhost:5173", // Vite default port
    methods: ["GET", "POST"]
  }
});

// Middlewares
app.use(cors());
app.use(express.json());

// Redis client setup (optional - fallback to memory if Redis not available)
let redisClient = null;
try {
  redisClient = createClient();
  await redisClient.connect();
  console.log('✅ Connected to Redis');
} catch (error) {
  console.log('⚠️ Redis not available, using in-memory storage');
  redisClient = null; // Ensure it's null if connection fails
}

// Initialize game managers
const roomManager = new RoomManager(redisClient);
const gameManager = new GameManager(io, roomManager);

// Routes
app.get('/', (req, res) => {
  res.json({ message: 'Sumathon.io Server is running!' });
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Socket.IO connection handling
io.on('connection', (socket) => {
  console.log(`🔗 Player connected: ${socket.id}`);

  // Test event to verify socket communication
  socket.on('test', (data) => {
    console.log('Test event received:', data);
    socket.emit('test-response', { message: 'Server received test' });
  });

  // Join room
  socket.on('join-room', async (data) => {
    const { playerName, roomCode } = data;
    try {
      const room = await roomManager.joinRoom(roomCode, {
        id: socket.id,
        name: playerName,
        score: 0
      });
      
      socket.join(roomCode);
      socket.roomCode = roomCode;
      socket.playerName = playerName;

      // Notify all players in room
      io.to(roomCode).emit('player-joined', {
        player: { id: socket.id, name: playerName, score: 0 },
        players: room.players,
        roomCode: roomCode
      });

      console.log(`👤 ${playerName} joined room ${roomCode}`);
    } catch (error) {
      socket.emit('error', { message: error.message });
    }
  });

  // Create room
  socket.on('create-room', async (data) => {
    const { playerName } = data;
    console.log(`🏠 Creating room for player: ${playerName}`);
    try {
      console.log('Calling roomManager.createRoom...');
      const roomCode = await roomManager.createRoom({
        id: socket.id,
        name: playerName,
        score: 0
      });
      console.log('Room created successfully, code:', roomCode);

      socket.join(roomCode);
      socket.roomCode = roomCode;
      socket.playerName = playerName;

      console.log('About to emit room-created event');
      socket.emit('room-created', { roomCode });
      console.log(`🏠 Room ${roomCode} created by ${playerName}`);
    } catch (error) {
      console.error('Error creating room:', error);
      socket.emit('error', { message: error.message });
    }
  });

  // Start game
  socket.on('start-game', async () => {
    if (socket.roomCode) {
      await gameManager.startGame(socket.roomCode);
    }
  });

  // Submit answer
  socket.on('submit-answer', async (data) => {
    const { answer, questionId } = data;
    if (socket.roomCode) {
      await gameManager.submitAnswer(socket.roomCode, socket.id, socket.playerName, answer, questionId);
    }
  });

  // Disconnect
  socket.on('disconnect', async () => {
    if (socket.roomCode && socket.playerName) {
      await roomManager.removePlayer(socket.roomCode, socket.id);
      
      socket.to(socket.roomCode).emit('player-left', {
        playerId: socket.id,
        playerName: socket.playerName
      });

      console.log(`👋 ${socket.playerName} left room ${socket.roomCode}`);
    }
    console.log(`🔌 Player disconnected: ${socket.id}`);
  });
});

const PORT = process.env.PORT || 3001;

server.listen(PORT, () => {
  console.log(`🚀 Sumathon.io server running on port ${PORT}`);
});