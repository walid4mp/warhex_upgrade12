/**
 * init-db.js — run with: node scripts/init-db.js
 * Creates all tables from schema.sql against the configured PostgreSQL.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

async function main() {
  const schema = fs.readFileSync(path.join(__dirname, '..', 'database', 'schema.sql'), 'utf8');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL || undefined });
  console.log('Connecting to PostgreSQL…');
  await pool.query(schema);
  console.log('✓ Schema applied successfully.');
  await pool.end();
}

main().catch(err => {
  console.error('✗ DB init failed:', err.message);
  process.exit(1);
});
