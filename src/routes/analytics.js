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

// GET /api/analytics/most-edited - Top 10 documents by revision count
router.get('/most-edited', async (req, res, next) => {
  try {
    const db = getDB();
    const collection = db.collection('documents');

    const pipeline = [
      {
        $project: {
          slug: 1,
          title: 1,
          content: 1,
          version: 1,
          tags: 1,
          metadata: 1,
          revision_history: 1,
          editCount: { $size: { $ifNull: ['$revision_history', []] } }
        }
      },
      { $sort: { editCount: -1 } },
      { $limit: 10 }
    ];

    const results = await collection.aggregate(pipeline).toArray();
    const upgradedResults = results.map(upgradeDocument);

    return res.status(200).json(upgradedResults);
  } catch (err) {
    next(err);
  }
});

// GET /api/analytics/tag-cooccurrence - Frequency of tag pairs
router.get('/tag-cooccurrence', async (req, res, next) => {
  try {
    const db = getDB();
    const collection = db.collection('documents');

    const pipeline = [
      // Filter to documents with at least 2 tags to speed up and filter out single/empty tags
      {
        $match: {
          $expr: {
            $gte: [{ $size: { $ifNull: ['$tags', []] } }, 2]
          }
        }
      },
      // Keep a copy of the tags array as allTags before unwinding
      {
        $project: {
          tags: 1,
          allTags: '$tags'
        }
      },
      // Unwind tags de-normalizes the document
      { $unwind: '$tags' },
      // Unwind allTags creates combinations of tags
      { $unwind: '$allTags' },
      // Compare to keep unique pairs and prevent self-matching and duplicate pairs (e.g. A-B and B-A)
      {
        $match: {
          $expr: {
            $lt: ['$tags', '$allTags']
          }
        }
      },
      // Group by the tag pair to count occurrences
      {
        $group: {
          _id: {
            tag1: '$tags',
            tag2: '$allTags'
          },
          count: { $sum: 1 }
        }
      },
      // Shape the output to return matching schema
      {
        $project: {
          _id: 0,
          tags: ['$_id.tag1', '$_id.tag2'],
          count: 1
        }
      },
      // Sort by co-occurrence count descending
      { $sort: { count: -1 } }
    ];

    const results = await collection.aggregate(pipeline).toArray();
    return res.status(200).json(results);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
