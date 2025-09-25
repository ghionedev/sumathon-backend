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
    origin: ["http://localhost:5173", "http://localhost:5174"], // Vite ports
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

      // Find the updated player data (with isHost property if applicable)
      const updatedPlayer = room.players.find(p => p.id === socket.id);

      // Notify all players in room
      io.to(roomCode).emit('player-joined', {
        player: updatedPlayer,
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

      // Get the updated room data to send back the host information
      const room = await roomManager.getRoom(roomCode);

      console.log('About to emit room-created event');
      socket.emit('room-created', { 
        roomCode,
        players: room.players,
        gameStatus: room.gameState
      });
      console.log(`🏠 Room ${roomCode} created by ${playerName}`);
    } catch (error) {
      console.error('Error creating room:', error);
      socket.emit('error', { message: error.message });
    }
  });

  // Start game
  socket.on('start-game', async () => {
    console.log(`🎮 Start game requested by ${socket.playerName} in room ${socket.roomCode}`);
    if (socket.roomCode) {
      try {
        await gameManager.startGame(socket.roomCode);
        console.log(`✅ Game started successfully in room ${socket.roomCode}`);
      } catch (error) {
        console.error(`❌ Error starting game in room ${socket.roomCode}:`, error);
        socket.emit('error', { message: error.message });
      }
    } else {
      console.log(`❌ No room code for player ${socket.playerName}`);
    }
  });

  // Submit answer
  socket.on('submit-answer', async (data) => {
    const { answer, questionId, responseTime } = data;
    if (socket.roomCode) {
      const result = await gameManager.submitAnswer(socket.roomCode, socket.id, socket.playerName, answer, questionId, responseTime);
      
      // Si la respuesta es incorrecta, emitir evento para el chat
      if (result && !result.isCorrect) {
        io.to(socket.roomCode).emit('wrong-answer', {
          playerName: socket.playerName,
          answer: answer
        });
      }
    }
  });

  // Chat messages
  socket.on('chat-message', (data) => {
    const { roomCode, playerName, message } = data;
    if (socket.roomCode === roomCode) {
      io.to(roomCode).emit('chat-message', {
        playerName,
        message,
        timestamp: new Date().toISOString()
      });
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

// Test endpoint to check if server is working
app.get('/test', (req, res) => {
  res.json({ 
    status: 'OK', 
    message: 'Sumathon.io backend is working!',
    timestamp: new Date().toISOString(),
    activeRooms: roomManager.rooms.size
  });
});

const PORT = process.env.PORT || 3001;

server.listen(PORT, () => {
  console.log(`🚀 Sumathon.io server running on port ${PORT}`);
});