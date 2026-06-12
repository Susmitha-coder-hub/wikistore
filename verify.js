const { MongoClient } = require('mongodb');
const http = require('http');

const API_BASE = 'http://localhost:3000';
const MONGO_URI = 'mongodb://localhost:27017/';
const DATABASE_NAME = 'wiki_store';

function request(method, path, body = null) {
  return new Promise((resolve, reject) => {
    const url = `${API_BASE}${path}`;
    const options = {
      method,
      headers: {
        'Content-Type': 'application/json'
      }
    };
    const req = http.request(url, options, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(data);
        } catch (e) {
          json = data;
        }
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: json
        });
      });
    });

    req.on('error', (err) => {
      reject(err);
    });

    if (body) {
      req.write(JSON.stringify(body));
    }
    req.end();
  });
}

async function runTests() {
  console.log('--- STARTING CONTRACT VERIFICATION TESTS ---');
  let failures = 0;

  function assert(condition, message) {
    if (!condition) {
      console.error(`❌ [FAIL] ${message}`);
      failures++;
    } else {
      console.log(`✅ [PASS] ${message}`);
    }
  }

  let client;
  let db;

  try {
    // Connect to database
    client = new MongoClient(MONGO_URI);
    await client.connect();
    db = client.db(DATABASE_NAME);
    console.log('Connected to local MongoDB database mapping successfully.');

    const col = db.collection('documents');
    
    // Clean up from prior runs to ensure repeatability
    await col.deleteOne({ slug: 'valid-unique-title-test' });
    await col.deleteOne({ slug: 'valid-unique-title-test-1' });

    // 1. Verify Docker-compose and Environment setup logs checked out (Manual log inspection confirmed).
    // Let's assert DB collection exists and counts
    const collections = await db.listCollections().toArray();
    const hasDocsColl = collections.some(col => col.name === 'documents');
    assert(hasDocsColl, 'documents collection exists in database');

    const docCount = await col.countDocuments({});
    assert(docCount >= 1000, `documents collection contains at least 1,000 documents (actual count: ${docCount})`);

    // 2. Verify indexes on slug (unique) and title/content (text)
    const indexes = await col.indexes();
    
    const slugIndex = indexes.find(idx => idx.key && idx.key.slug === 1);
    assert(slugIndex !== undefined, 'Index on "slug" exists');
    assert(slugIndex && slugIndex.unique === true, 'Index on "slug" is unique');

    const textIndex = indexes.find(idx => idx.weights && idx.weights.title && idx.weights.content);
    assert(textIndex !== undefined, 'Text index on "title" and "content" exists');

    // 3. Verify sample document structure
    const sampleDoc = await col.findOne({});
    assert(sampleDoc !== null, 'Found a sample document in database');
    if (sampleDoc) {
      assert(typeof sampleDoc.slug === 'string', 'Sample document: slug is string');
      assert(typeof sampleDoc.title === 'string', 'Sample document: title is string');
      assert(typeof sampleDoc.content === 'string', 'Sample document: content is string');
      assert(typeof sampleDoc.version === 'number', 'Sample document: version is number');
      assert(Array.isArray(sampleDoc.tags), 'Sample document: tags is array');
      assert(typeof sampleDoc.metadata === 'object', 'Sample document: metadata is object');
      assert(sampleDoc.metadata.createdAt instanceof Date, 'Sample document: metadata.createdAt is date');
      assert(sampleDoc.metadata.updatedAt instanceof Date, 'Sample document: metadata.updatedAt is date');
      assert(Array.isArray(sampleDoc.revision_history), 'Sample document: revision_history is array');
    }

    // 4. Test POST /api/documents (Creation)
    const newDocBody = {
      title: 'Valid Unique Title Test',
      content: 'This is test content containing docker and mongodb for text search verification.',
      tags: ['test-tag-1', 'test-tag-2'],
      authorName: 'John Tester',
      authorEmail: 'john@example.com'
    };
    const postRes = await request('POST', '/api/documents', newDocBody);
    assert(postRes.statusCode === 201, 'POST /api/documents returns 201 Created');
    
    const createdDoc = postRes.body;
    assert(createdDoc.slug === 'valid-unique-title-test', 'POST /api/documents response contains slug: "valid-unique-title-test"');
    assert(createdDoc.version === 1, 'POST /api/documents response has version set to 1');
    assert(createdDoc.metadata.author.name === 'John Tester', 'POST /api/documents author name is saved');
    assert(createdDoc.metadata.author.id !== null, 'POST /api/documents author id is generated');

    // Query DB by returned slug and check correct insertion
    const insertedDoc = await col.findOne({ slug: createdDoc.slug });
    assert(insertedDoc !== null, 'Newly created document successfully inserted into the database');
    assert(insertedDoc.title === newDocBody.title, 'Document title matches in DB');

    // 5. Test GET /api/documents/:slug
    const getRes = await request('GET', `/api/documents/${createdDoc.slug}`);
    assert(getRes.statusCode === 200, 'GET /api/documents/:slug returns 200 OK');
    assert(getRes.body.slug === createdDoc.slug, 'GET response body matches created document');

    const getRes404 = await request('GET', '/api/documents/non-existent-slug-uuid');
    assert(getRes404.statusCode === 404, 'GET for non-existent slug returns 404 Not Found');

    // 6. Test successful PUT /api/documents/:slug with OCC
    const putSuccessBody = {
      title: 'Updated Title Test',
      content: 'New content for testing OCC updating.',
      version: 1 // version client currently has
    };
    const putSuccessRes = await request('PUT', `/api/documents/${createdDoc.slug}`, putSuccessBody);
    assert(putSuccessRes.statusCode === 200, 'Successful OCC update returns 200 OK');
    
    const updatedDoc = putSuccessRes.body;
    assert(updatedDoc.title === 'Updated Title Test', 'Updated document contains new title');
    assert(updatedDoc.version === 2, 'Successful OCC update increments version to 2');
    assert(updatedDoc.revision_history.length === 2, 'Revision history contains a new entry for version 2');
    assert(updatedDoc.revision_history[1].version === 2, 'New revision has version 2');

    // 7. Test PUT conflict handling (409)
    const putConflictBody = {
      title: 'Conflict Title Test',
      content: 'Content that will conflict.',
      version: 1 // outdated version (current version in DB is 2)
    };
    const putConflictRes = await request('PUT', `/api/documents/${createdDoc.slug}`, putConflictBody);
    assert(putConflictRes.statusCode === 409, 'Outdated version PUT returns 409 Conflict');
    assert(putConflictRes.body.slug === createdDoc.slug, '409 response body contains the document');
    assert(putConflictRes.body.version === 2, '409 response contains the latest version (2) from DB');
    
    // Verify document in DB was NOT modified by the failed conflicted update
    const dbDocAfterConflict = await col.findOne({ slug: createdDoc.slug });
    assert(dbDocAfterConflict.title === 'Updated Title Test', 'Document in DB was not modified by conflicting update');

    // 8. Full-Text Search Relevance Sorting
    // Insert search test pages
    await col.deleteMany({ tags: 'search-test' });
    await col.insertOne({
      slug: 'search-target-high',
      title: 'apple banana keyword keyword',
      content: 'keyword keyword keyword',
      version: 1,
      tags: ['search-test', 'fruit'],
      metadata: { author: 'Apple Master', createdAt: new Date(), updatedAt: new Date(), wordCount: 5 },
      revision_history: []
    });
    await col.insertOne({
      slug: 'search-target-low',
      title: 'apple other fruit',
      content: 'keyword text',
      version: 1,
      tags: ['search-test'],
      metadata: { author: 'Apple Novice', createdAt: new Date(), updatedAt: new Date(), wordCount: 5 },
      revision_history: []
    });

    const searchRes = await request('GET', '/api/search?q=keyword');
    assert(searchRes.statusCode === 200, 'GET /api/search?q=keyword returns 200 OK');
    assert(Array.isArray(searchRes.body), 'Search results is an array');
    
    const searchTestResults = searchRes.body.filter(doc => doc.tags.includes('search-test'));
    assert(searchTestResults.length === 2, 'Search query found both test documents containing the keyword');
    assert(searchTestResults[0].slug === 'search-target-high', 'Results sorted in descending order of relevance score');
    assert(searchTestResults[0].score !== undefined, 'Search result contains a "score" field');

    // 9. Full-Text Search combined with Tag Filter
    const searchTagRes = await request('GET', '/api/search?q=keyword&tags=search-test,fruit');
    assert(searchTagRes.statusCode === 200, 'GET /api/search with tags filter returns 200 OK');
    
    const tagFilteredResults = searchTagRes.body;
    assert(tagFilteredResults.length > 0, 'Found results for search and tag constraints');
    const allHaveFruitTag = tagFilteredResults.every(doc => doc.tags.includes('fruit'));
    assert(allHaveFruitTag, 'All returned documents match ALL of the specified tags');

    // 10. Analytics - Most Edited
    const mostEditedRes = await request('GET', '/api/analytics/most-edited');
    assert(mostEditedRes.statusCode === 200, 'GET /api/analytics/most-edited returns 200 OK');
    assert(Array.isArray(mostEditedRes.body), 'Analytics: most-edited is array');
    assert(mostEditedRes.body.length <= 10, 'Analytics: most-edited returns at most 10 documents');
    if (mostEditedRes.body.length > 1) {
      const firstHistoryLen = mostEditedRes.body[0].revision_history.length;
      const secondHistoryLen = mostEditedRes.body[1].revision_history.length;
      assert(firstHistoryLen >= secondHistoryLen, 'Analytics: most-edited is sorted by revision count descending');
    }

    // 11. Analytics - Tag Co-occurrence
    const tagCoRes = await request('GET', '/api/analytics/tag-cooccurrence');
    assert(tagCoRes.statusCode === 200, 'GET /api/analytics/tag-cooccurrence returns 200 OK');
    assert(Array.isArray(tagCoRes.body), 'Analytics: tag-cooccurrence is array');
    if (tagCoRes.body.length > 0) {
      const sampleItem = tagCoRes.body[0];
      assert(Array.isArray(sampleItem.tags) && sampleItem.tags.length === 2, 'Each item contains a pair of tags');
      assert(typeof sampleItem.count === 'number', 'Each item contains a count field');
      if (tagCoRes.body.length > 1) {
        assert(tagCoRes.body[0].count >= tagCoRes.body[1].count, 'Analytics: tag-cooccurrence is sorted by count descending');
      }
    }

    // 12. Lazy On-Read Upgrade validation
    // Directly insert a document with old author schema
    const oldSchemaDoc = {
      slug: 'old-author-schema-slug',
      title: 'Old Author Schema Test',
      content: 'This page has an old author string schema.',
      version: 1,
      tags: [],
      metadata: {
        author: 'Old Author Name', // String
        createdAt: new Date(),
        updatedAt: new Date(),
        wordCount: 8
      },
      revision_history: []
    };
    await col.deleteOne({ slug: 'old-author-schema-slug' });
    await col.insertOne(oldSchemaDoc);

    const lazyGetRes = await request('GET', '/api/documents/old-author-schema-slug');
    assert(lazyGetRes.statusCode === 200, 'GET old schema document returns 200 OK');
    const lazyUpgradedAuthor = lazyGetRes.body.metadata.author;
    assert(typeof lazyUpgradedAuthor === 'object', 'Transparently upgraded metadata.author to an object');
    assert(lazyUpgradedAuthor.id === null, 'Upgraded author contains id: null');
    assert(lazyUpgradedAuthor.name === 'Old Author Name', 'Upgraded author contains name: "Old Author Name"');
    assert(lazyUpgradedAuthor.email === null, 'Upgraded author contains email: null');

    // Confirm that the document in the DB itself was NOT modified yet (as this is lazy on-read in memory)
    const dbDocAfterLazy = await col.findOne({ slug: 'old-author-schema-slug' });
    assert(typeof dbDocAfterLazy.metadata.author === 'string', 'Lazy migration did not write to DB (read-only)');

  } catch (err) {
    console.error('Test Execution Error:', err);
    failures++;
  } finally {
    if (client) {
      await client.close();
    }
  }

  console.log(`\n--- TEST SUMMARY: ${failures === 0 ? 'ALL PASSED!' : `${failures} FAILURE(S)`} ---`);
  process.exit(failures === 0 ? 0 : 1);
}

runTests();
