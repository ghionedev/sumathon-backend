import { v4 as uuidv4 } from 'uuid';

/**
 * Manages game logic, questions, and scoring
 */
export class GameManager {
  constructor(io, roomManager) {
    this.io = io;
    this.roomManager = roomManager;
    this.gameTimers = new Map(); // Store game timers
  }

  /**
   * Starts a game in a room
   * @param {string} roomCode 
   */
  async startGame(roomCode) {
    const room = await this.roomManager.getRoom(roomCode);
    if (!room) {
      throw new Error('Room not found');
    }

    if (room.players.length < 1) {
      throw new Error('Need at least 1 player to start');
    }

    room.gameState = 'playing';
    room.currentQuestionIndex = 0;
    room.questionsAnswered = 0;

    await this.roomManager.updateRoom(roomCode, room);

    // Notify all players game is starting
    this.io.to(roomCode).emit('game-starting', {
      message: 'Game starting in 3 seconds...',
      players: room.players
    });

    // Start first question after 3 seconds
    setTimeout(() => {
      this.sendNextQuestion(roomCode);
    }, 3000);
  }

  /**
   * Generates a math question
   * @returns {Object} Question object with problem and answer
   */
  generateQuestion() {
    const operations = ['+', '-', '*'];
    const operation = operations[Math.floor(Math.random() * operations.length)];
    
    let num1, num2, answer;

    switch (operation) {
      case '+':
        num1 = Math.floor(Math.random() * 50) + 1;
        num2 = Math.floor(Math.random() * 50) + 1;
        answer = num1 + num2;
        break;
      case '-':
        num1 = Math.floor(Math.random() * 50) + 20;
        num2 = Math.floor(Math.random() * num1);
        answer = num1 - num2;
        break;
      case '*':
        num1 = Math.floor(Math.random() * 12) + 1;
        num2 = Math.floor(Math.random() * 12) + 1;
        answer = num1 * num2;
        break;
    }

    return {
      id: uuidv4(),
      problem: `${num1} ${operation} ${num2}`,
      answer: answer,
      timestamp: Date.now()
    };
  }

  /**
   * Sends next question to all players in room
   * @param {string} roomCode 
   */
  async sendNextQuestion(roomCode) {
    const room = await this.roomManager.getRoom(roomCode);
    if (!room || room.gameState !== 'playing') return;

    // Check if game is finished
    if (room.questionsAnswered >= room.gameSettings.questionsPerGame) {
      await this.endGame(roomCode);
      return;
    }

    const question = this.generateQuestion();
    room.currentQuestion = question;
    room.currentQuestionIndex = (room.currentQuestionIndex || 0) + 1;

    await this.roomManager.updateRoom(roomCode, room);

    // Send question to all players
    this.io.to(roomCode).emit('new-question', {
      question: {
        id: question.id,
        problem: question.problem,
        questionNumber: room.currentQuestionIndex,
        totalQuestions: room.gameSettings.questionsPerGame
      },
      timeLimit: room.gameSettings.timePerQuestion
    });

    console.log(`📝 Question sent to room ${roomCode}: ${question.problem} = ${question.answer}`);

    // Set timer for question timeout
    const timer = setTimeout(() => {
      this.questionTimeout(roomCode, question.id);
    }, room.gameSettings.timePerQuestion);

    this.gameTimers.set(`${roomCode}:${question.id}`, timer);
  }

  /**
   * Handles question timeout
   * @param {string} roomCode 
   * @param {string} questionId 
   */
  async questionTimeout(roomCode, questionId) {
    const room = await this.roomManager.getRoom(roomCode);
    if (!room || !room.currentQuestion || room.currentQuestion.id !== questionId) {
      return;
    }

    // Clear timer
    this.gameTimers.delete(`${roomCode}:${questionId}`);

    // Notify timeout
    this.io.to(roomCode).emit('question-timeout', {
      correctAnswer: room.currentQuestion.answer,
      message: '⏰ Time\'s up!'
    });

    room.questionsAnswered++;
    await this.roomManager.updateRoom(roomCode, room);

    // Send next question after 2 seconds
    setTimeout(() => {
      this.sendNextQuestion(roomCode);
    }, 2000);
  }

  /**
   * Submits an answer for validation
   * @param {string} roomCode 
   * @param {string} playerId 
   * @param {string} playerName 
   * @param {number} answer 
   * @param {string} questionId 
   */
  async submitAnswer(roomCode, playerId, playerName, answer, questionId) {
    const room = await this.roomManager.getRoom(roomCode);
    if (!room || room.gameState !== 'playing' || !room.currentQuestion) {
      return;
    }

    // Check if this is the current question
    if (room.currentQuestion.id !== questionId) {
      return;
    }

    const isCorrect = parseInt(answer) === room.currentQuestion.answer;

    if (isCorrect) {
      // First correct answer gets points
      const points = 100;
      const player = room.players.find(p => p.id === playerId);
      if (player) {
        player.score += points;
      }

      // Clear the question timer
      const timerKey = `${roomCode}:${questionId}`;
      if (this.gameTimers.has(timerKey)) {
        clearTimeout(this.gameTimers.get(timerKey));
        this.gameTimers.delete(timerKey);
      }

      // Update room
      room.questionsAnswered++;
      await this.roomManager.updateRoom(roomCode, room);

      // Notify all players
      this.io.to(roomCode).emit('correct-answer', {
        playerId,
        playerName,
        answer: room.currentQuestion.answer,
        points,
        players: room.players.sort((a, b) => b.score - a.score)
      });

      console.log(`✅ ${playerName} answered correctly: ${room.currentQuestion.problem} = ${answer}`);

      // Send next question after 2 seconds
      setTimeout(() => {
        this.sendNextQuestion(roomCode);
      }, 2000);
    }
  }

  /**
   * Ends the game and shows final results
   * @param {string} roomCode 
   */
  async endGame(roomCode) {
    const room = await this.roomManager.getRoom(roomCode);
    if (!room) return;

    room.gameState = 'finished';
    await this.roomManager.updateRoom(roomCode, room);

    // Get final leaderboard
    const leaderboard = await this.roomManager.getLeaderboard(roomCode);

    // Clear any remaining timers
    for (const [key, timer] of this.gameTimers.entries()) {
      if (key.startsWith(roomCode)) {
        clearTimeout(timer);
        this.gameTimers.delete(key);
      }
    }

    // Send final results
    this.io.to(roomCode).emit('game-finished', {
      leaderboard,
      message: '🎉 Game finished!',
      winner: leaderboard[0] || null
    });

    console.log(`🏆 Game finished in room ${roomCode}. Winner: ${leaderboard[0]?.name || 'None'}`);

    // Reset room after 10 seconds
    setTimeout(async () => {
      const currentRoom = await this.roomManager.getRoom(roomCode);
      if (currentRoom) {
        currentRoom.gameState = 'waiting';
        currentRoom.players.forEach(p => p.score = 0);
        currentRoom.currentQuestion = null;
        currentRoom.questionsAnswered = 0;
        currentRoom.currentQuestionIndex = 0;
        await this.roomManager.updateRoom(roomCode, currentRoom);

        this.io.to(roomCode).emit('room-reset', {
          message: 'Room reset! Ready for a new game.',
          players: currentRoom.players
        });
      }
    }, 10000);
  }

  /**
   * Gets current game status for a room
   * @param {string} roomCode 
   * @returns {Object} Game status
   */
  async getGameStatus(roomCode) {
    const room = await this.roomManager.getRoom(roomCode);
    if (!room) return null;

    return {
      gameState: room.gameState,
      players: room.players,
      currentQuestion: room.currentQuestion ? {
        id: room.currentQuestion.id,
        problem: room.currentQuestion.problem,
        questionNumber: room.currentQuestionIndex,
        totalQuestions: room.gameSettings.questionsPerGame
      } : null,
      questionsAnswered: room.questionsAnswered || 0,
      totalQuestions: room.gameSettings.questionsPerGame
    };
  }
}