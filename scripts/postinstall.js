/**
 * postinstall.js — ensures data dir + JSON fallback exists even without PostgreSQL
 */
const fs = require('fs');
const path = require('path');

const dataDir = path.join(__dirname, '..', 'data');
const usersFile = path.join(dataDir, 'users.json');
const matchesFile = path.join(dataDir, 'matches.json');

if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
if (!fs.existsSync(usersFile)) fs.writeFileSync(usersFile, '[]');
if (!fs.existsSync(matchesFile)) fs.writeFileSync(matchesFile, '[]');

// Create .env from example if missing
const envFile = path.join(__dirname, '..', '.env');
const envExample = path.join(__dirname, '..', '.env.example');
if (!fs.existsSync(envFile) && fs.existsSync(envExample)) {
  fs.copyFileSync(envExample, envFile);
}

console.log('✓ postinstall: data files ready');
