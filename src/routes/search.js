const express = require('express');
const router = express.Router();
const { getDB } = require('../db');

// Helper to upgrade old author schema on read
function upgradeDocument(doc) {
  if (!doc) return doc;
  if (doc.metadata && typeof doc.metadata.author === 'string') {
    doc.metadata.author = {
      id: null,
      name: doc.metadata.author,
      email: null
    };
  }
  return doc;
}

// GET /api/search - Full-text search and tag filtering
router.get('/', async (req, res, next) => {
  try {
    const { q, tags } = req.query;

    if (!q) {
      return res.status(400).json({ error: 'Search term "q" is required.' });
    }

    const db = getDB();
    const collection = db.collection('documents');

    // Build Mongo query
    const query = {
      $text: { $search: q }
    };

    if (tags) {
      // Split tags and clean whitespaces
      const tagList = tags.split(',').map(tag => tag.trim()).filter(Boolean);
      if (tagList.length > 0) {
        query.tags = { $all: tagList };
      }
    }

    // Execute query with relevance score projection and sorting
    const results = await collection
      .find(query)
      .project({ score: { $meta: 'textScore' } })
      .sort({ score: { $meta: 'textScore' } })
      .toArray();

    // Map each document to apply lazy schema migration if necessary
    const upgradedResults = results.map(upgradeDocument);

    return res.status(200).json(upgradedResults);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
