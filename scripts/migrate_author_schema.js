const { MongoClient } = require('mongodb');
const path = require('path');
// Try to load dotenv from project root
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/';
const DATABASE_NAME = process.env.DATABASE_NAME || 'wiki_store';

async function runMigration() {
  console.log('Starting background author schema migration...');
  console.log(`Connecting to: ${MONGO_URI}, DB: ${DATABASE_NAME}`);
  
  const client = new MongoClient(MONGO_URI);
  try {
    await client.connect();
    const db = client.db(DATABASE_NAME);
    const collection = db.collection('documents');

    // Query for documents where metadata.author is of type string
    const query = { 'metadata.author': { $type: 'string' } };
    
    const totalToMigrate = await collection.countDocuments(query);
    console.log(`Found ${totalToMigrate} documents requiring migration.`);

    if (totalToMigrate === 0) {
      console.log('No documents require migration. Exiting.');
      return;
    }

    const batchSize = 1000;
    let migratedCount = 0;

    while (true) {
      // Fetch next batch of old-schema documents
      const docs = await collection.find(query).limit(batchSize).toArray();
      if (docs.length === 0) {
        break;
      }

      console.log(`Processing batch of ${docs.length} documents...`);

      const operations = docs.map(doc => {
        const authorString = doc.metadata.author;
        return {
          updateOne: {
            filter: { _id: doc._id },
            update: {
              $set: {
                'metadata.author': {
                  id: null,
                  name: authorString,
                  email: null
                }
              }
            }
          }
        };
      });

      const result = await collection.bulkWrite(operations);
      migratedCount += result.modifiedCount;
      console.log(`Successfully migrated ${result.modifiedCount} documents. Progress: ${migratedCount}/${totalToMigrate}`);

      // Small pause to yield database and script CPU cycles
      await new Promise(resolve => setTimeout(resolve, 50));
    }

    console.log(`Migration complete. Total documents updated: ${migratedCount}`);
  } catch (error) {
    console.error('Migration failed with error:', error);
  } finally {
    await client.close();
  }
}

runMigration();
