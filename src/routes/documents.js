const express = require('express');
const router = express.Router();
const { getDB } = require('../db');
const slugify = require('../utils/slugify');

// Helper function to transparently upgrade old author schema on read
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

// POST /api/documents - Create a new document
router.post('/', async (req, res, next) => {
  try {
    const { title, content, tags, authorName, authorEmail } = req.body;
    
    if (!title || !content) {
      return res.status(400).json({ error: 'Title and content are required.' });
    }

    const db = getDB();
    const collection = db.collection('documents');

    // Generate unique slug
    let baseSlug = slugify(title);
    let slug = baseSlug;
    let counter = 1;
    while (await collection.findOne({ slug })) {
      slug = `${baseSlug}-${counter++}`;
    }

    const authorId = `user-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
    const wordCount = content.split(/\s+/).filter(Boolean).length;
    const now = new Date();

    const newDoc = {
      slug,
      title,
      content,
      version: 1,
      tags: Array.isArray(tags) ? tags : [],
      metadata: {
        author: {
          id: authorId,
          name: authorName || 'Anonymous',
          email: authorEmail || null
        },
        createdAt: now,
        updatedAt: now,
        wordCount
      },
      revision_history: [
        {
          version: 1,
          updatedAt: now,
          authorId: authorId,
          contentDiff: 'Initial creation'
        }
      ]
    };

    await collection.insertOne(newDoc);
    
    return res.status(201).json(upgradeDocument(newDoc));
  } catch (err) {
    next(err);
  }
});

// GET /api/documents/:slug - Retrieve a document by slug (with transparent lazy migration)
router.get('/:slug', async (req, res, next) => {
  try {
    const { slug } = req.params;
    const db = getDB();
    const collection = db.collection('documents');

    const doc = await collection.findOne({ slug });
    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }

    return res.status(200).json(upgradeDocument(doc));
  } catch (err) {
    next(err);
  }
});

// DELETE /api/documents/:slug - Delete a document
router.delete('/:slug', async (req, res, next) => {
  try {
    const { slug } = req.params;
    const db = getDB();
    const collection = db.collection('documents');

    const result = await collection.deleteOne({ slug });
    if (result.deletedCount === 0) {
      return res.status(404).json({ error: 'Document not found' });
    }

    return res.status(200).json({ message: 'Document deleted successfully' });
  } catch (err) {
    next(err);
  }
});

// PUT /api/documents/:slug - Update a document using OCC
router.put('/:slug', async (req, res, next) => {
  try {
    const { slug } = req.params;
    const { title, content, version } = req.body;

    if (version === undefined || version === null) {
      return res.status(400).json({ error: 'Version is required for Optimistic Concurrency Control.' });
    }

    const db = getDB();
    const collection = db.collection('documents');

    const expectedVersion = parseInt(version, 10);
    const newVersion = expectedVersion + 1;
    const now = new Date();
    const wordCount = content ? content.split(/\s+/).filter(Boolean).length : 0;

    // Build fields to set dynamically
    const updateFields = {
      'metadata.updatedAt': now
    };
    if (title !== undefined) updateFields.title = title;
    if (content !== undefined) {
      updateFields.content = content;
      updateFields['metadata.wordCount'] = wordCount;
    }

    const updatedDoc = await collection.findOneAndUpdate(
      { slug, version: expectedVersion },
      {
        $set: updateFields,
        $inc: { version: 1 },
        $push: {
          revision_history: {
            $each: [{
              version: newVersion,
              updatedAt: now,
              authorId: 'user-client',
              contentDiff: `Updated content to version ${newVersion}`
            }],
            $slice: -20
          }
        }
      },
      { returnDocument: 'after' }
    );

    // If update fails (returned null), it means slug or version didn't match
    if (!updatedDoc) {
      // Check if document exists at all
      const latestDoc = await collection.findOne({ slug });
      if (!latestDoc) {
        return res.status(404).json({ error: 'Document not found' });
      }
      // Conflict case: document exists, but version is different
      return res.status(409).json(upgradeDocument(latestDoc));
    }

    return res.status(200).json(upgradeDocument(updatedDoc));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
