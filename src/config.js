require('dotenv').config();

module.exports = {
  PORT: process.env.PORT || 3000,
  MONGO_URI: process.env.MONGO_URI || 'mongodb://localhost:27017/',
  DATABASE_NAME: process.env.DATABASE_NAME || 'wiki_store'
};
