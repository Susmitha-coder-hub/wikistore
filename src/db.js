const { MongoClient } = require('mongodb');
const fs = require('fs');
const path = require('path');
const { XMLParser } = require('fast-xml-parser');
const config = require('./config');
const slugify = require('./utils/slugify');

let db = null;
let client = null;

async function connectDB() {
  if (db) return db;
  
  console.log(`Connecting to MongoDB at: ${config.MONGO_URI}`);
  client = new MongoClient(config.MONGO_URI);
  await client.connect();
  db = client.db(config.DATABASE_NAME);
  console.log(`Connected to database: ${config.DATABASE_NAME}`);
  return db;
}

function getDB() {
  if (!db) {
    throw new Error('Database not initialized. Call connectDB() first.');
  }
  return db;
}

// Function to generate the XML stub file
function generateXmlStub(filePath) {
  console.log(`Generating mock Wikipedia XML stub at ${filePath}...`);
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const writeStream = fs.createWriteStream(filePath, 'utf8');
  writeStream.write('<mediawiki xmlns="http://www.mediawiki.org/xml/export-0.10/">\n');

  const authors = [
    { id: 'user-101', name: 'Alice Smith', email: 'alice@example.com' },
    { id: 'user-102', name: 'Bob Jones', email: 'bob@example.com' },
    { id: 'user-103', name: 'Charlie Brown', email: 'charlie@example.com' },
    { id: 'user-104', name: 'Diana Prince', email: 'diana@example.com' },
    { id: 'user-105', name: 'Evan Wright', email: 'evan@example.com' }
  ];

  const tagPool = ['mongodb', 'guide', 'api-design', 'database', 'node', 'express', 'javascript', 'concurrency', 'docker', 'scaling'];

  // Write 10,000 pages to XML
  for (let i = 1; i <= 10000; i++) {
    const title = `Wiki Page ${i}`;
    const authorIndex = i % authors.length;
    const author = authors[authorIndex];
    
    // Generate co-occurring tags
    const tags = [];
    if (i % 3 === 0) {
      tags.push('mongodb', 'api-design');
    }
    if (i % 4 === 0) {
      tags.push('guide', 'node');
    }
    if (i % 5 === 0) {
      tags.push('express', 'javascript');
    }
    if (tags.length === 0) {
      tags.push(tagPool[i % tagPool.length]);
    }
    
    const uniqueTags = [...new Set(tags)];
    const text = `This is the rich content for wiki page number ${i}. It covers topics about ${uniqueTags.join(' and ')}. MongoDB is a document database.`;

    writeStream.write('  <page>\n');
    writeStream.write(`    <title>${title}</title>\n`);
    writeStream.write(`    <id>${i}</id>\n`);
    writeStream.write('    <revision>\n');
    writeStream.write(`      <id>${1000 + i}</id>\n`);
    writeStream.write(`      <timestamp>2026-06-12T04:00:00Z</timestamp>\n`);
    writeStream.write('      <contributor>\n');
    writeStream.write(`        <username>${author.name}</username>\n`);
    writeStream.write(`        <id>${author.id}</id>\n`);
    writeStream.write(`        <email>${author.email}</email>\n`);
    writeStream.write('      </contributor>\n');
    writeStream.write(`      <text xml:space="preserve" tags="${uniqueTags.join(',')}">${text}</text>\n`);
    writeStream.write('    </revision>\n');
    writeStream.write('  </page>\n');
  }

  writeStream.write('</mediawiki>\n');
  writeStream.end();
  console.log('XML stub generated successfully.');
}

async function seedDatabase() {
  const database = getDB();
  const collection = database.collection('documents');

  const count = await collection.estimatedDocumentCount();
  if (count > 0) {
    console.log(`Documents collection already has ${count} records. Skipping seeding.`);
    return;
  }

  console.log('Seeding database from XML stub...');
  const xmlPath = path.join(__dirname, '../data/wikipedia_stub.xml');
  
  if (!fs.existsSync(xmlPath)) {
    generateXmlStub(xmlPath);
    // Wait a brief moment to ensure write stream closes
    await new Promise(resolve => setTimeout(resolve, 500));
  }

  console.log('Reading and parsing XML stub...');
  const xmlContent = fs.readFileSync(xmlPath, 'utf8');
  
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: ''
  });
  
  const parsed = parser.parse(xmlContent);
  const pages = parsed.mediawiki.page;

  console.log(`Parsed ${pages.length} pages. Mapping to document schema...`);
  const documents = [];
  const seenSlugs = new Set();

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const title = page.title;
    const id = page.id;
    const revision = page.revision;
    const contributor = revision.contributor;
    const textObj = revision.text;
    
    const content = textObj['#text'] || '';
    const tagsAttr = textObj['tags'] || '';
    const tags = tagsAttr ? tagsAttr.split(',') : [];
    
    // Slugify with collision detection
    let baseSlug = slugify(title);
    let slug = baseSlug;
    let counter = 1;
    while (seenSlugs.has(slug)) {
      slug = `${baseSlug}-${counter++}`;
    }
    seenSlugs.add(slug);

    // 10% old author schema: "author": "string"
    const isOldSchema = (i % 10 === 0);
    let authorField;
    if (isOldSchema) {
      authorField = contributor.username;
    } else {
      authorField = {
        id: contributor.id,
        name: contributor.username,
        email: contributor.email
      };
    }

    // Generate revision history of varying lengths to test analytics
    const numRevisions = i % 22; // 0 to 21
    const revisionHistory = [];
    const version = numRevisions === 0 ? 1 : numRevisions;
    
    for (let r = 1; r <= numRevisions; r++) {
      revisionHistory.push({
        version: r,
        updatedAt: new Date(new Date(revision.timestamp).getTime() + r * 3600000),
        authorId: contributor.id,
        contentDiff: `Revision ${r} for page ${id}`
      });
    }
    
    // Cap at 20 revisions
    const cappedHistory = revisionHistory.slice(-20);

    documents.push({
      slug,
      title,
      content,
      version,
      tags,
      metadata: {
        author: authorField,
        createdAt: new Date(revision.timestamp),
        updatedAt: numRevisions > 0 ? new Date(new Date(revision.timestamp).getTime() + numRevisions * 3600000) : new Date(revision.timestamp),
        wordCount: content.split(/\s+/).filter(Boolean).length
      },
      revision_history: cappedHistory
    });
  }

  console.log('Inserting 10,000 documents in batch...');
  // Chunk inserts to avoid exceeding BSON limits in one command
  const chunkSize = 2000;
  for (let i = 0; i < documents.length; i += chunkSize) {
    const chunk = documents.slice(i, i + chunkSize);
    await collection.insertMany(chunk);
  }
  
  console.log('Seeding completed. Creating indexes...');
  // Index on slug (unique)
  await collection.createIndex({ slug: 1 }, { unique: true });
  // Text index on title and content
  await collection.createIndex({ title: 'text', content: 'text' });
  console.log('Database indexes initialized.');
}

async function closeDB() {
  if (client) {
    await client.close();
    db = null;
    client = null;
    console.log('Database connection closed.');
  }
}

module.exports = {
  connectDB,
  getDB,
  seedDatabase,
  closeDB
};
