const express = require('express');
const router = express.Router();
const { getDB } = require('../db');

let migrationState = {
  isMigrating: false,
  totalToMigrate: 0,
  migratedCount: 0,
  error: null
};

// GET /api/migration/status
router.get('/status', async (req, res, next) => {
  try {
    const db = getDB();
    const collection = db.collection('documents');

    const query = { 'metadata.author': { $type: 'string' } };
    const totalToMigrate = await collection.countDocuments(query);
    const totalCount = await collection.countDocuments({});
    
    // If not actively migrating, sync totalToMigrate
    if (!migrationState.isMigrating) {
      migrationState.totalToMigrate = totalToMigrate;
      migrationState.migratedCount = 0;
    }

    return res.status(200).json({
      isMigrating: migrationState.isMigrating,
      totalToMigrate: migrationState.totalToMigrate,
      migratedCount: migrationState.migratedCount,
      totalCount,
      error: migrationState.error
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/migration/run
router.post('/run', async (req, res, next) => {
  try {
    if (migrationState.isMigrating) {
      return res.status(400).json({ error: 'Migration is already in progress.' });
    }

    const db = getDB();
    const collection = db.collection('documents');
    const query = { 'metadata.author': { $type: 'string' } };
    const totalToMigrate = await collection.countDocuments(query);

    if (totalToMigrate === 0) {
      return res.status(200).json({ message: 'No documents require migration.' });
    }

    // Initialize migration state
    migrationState.isMigrating = true;
    migrationState.totalToMigrate = totalToMigrate;
    migrationState.migratedCount = 0;
    migrationState.error = null;

    // Run migration in background
    (async () => {
      try {
        const batchSize = 500;
        while (true) {
          const docs = await collection.find(query).limit(batchSize).toArray();
          if (docs.length === 0) break;

          const operations = docs.map(doc => {
            const authorString = doc.metadata.author;
            return {
              updateOne: {
                filter: { _id: doc._id },
                update: {
                  $set: {
                    'metadata.author': {
                      id: `user-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
                      name: authorString,
                      email: null
                    }
                  }
                }
              }
            };
          });

          const result = await collection.bulkWrite(operations);
          migrationState.migratedCount += result.modifiedCount;

          // Pause briefly to simulate realistic background task and avoid locking DB
          await new Promise(resolve => setTimeout(resolve, 80));
        }
      } catch (err) {
        console.error('Background migration error:', err);
        migrationState.error = err.message;
      } finally {
        migrationState.isMigrating = false;
      }
    })();

    return res.status(200).json({ message: 'Migration started in background.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
