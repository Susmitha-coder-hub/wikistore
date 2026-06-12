const express = require('express');
const config = require('./config');
const { connectDB, seedDatabase } = require('./db');

const documentsRouter = require('./routes/documents');
const searchRouter = require('./routes/search');
const analyticsRouter = require('./routes/analytics');
const migrationRouter = require('./routes/migration');

const app = express();

// Parse JSON request bodies
app.use(express.json());

// Register API Routes
app.use('/api/documents', documentsRouter);
app.use('/api/search', searchRouter);
app.use('/api/analytics', analyticsRouter);
app.use('/api/migration', migrationRouter);

// Serve static assets from public folder
app.use(express.static('public'));

// Basic health check route
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'OK' });
});

// Centralized error handling middleware
app.use((err, req, res, next) => {
  console.error('Unhandled server error:', err);
  res.status(500).json({
    error: 'Internal Server Error',
    message: err.message
  });
});

async function startServer() {
  try {
    // 1. Connect to MongoDB
    await connectDB();

    // 2. Automatically seed data if empty
    await seedDatabase();

    // 3. Start listening for client requests
    app.listen(config.PORT, () => {
      console.log(`Collaborative Document Store API running on port ${config.PORT}`);
    });
  } catch (err) {
    console.error('Failed to start Collaborative Document Store server:', err);
    process.exit(1);
  }
}

startServer();
