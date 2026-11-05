#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const rawUrl = process.argv[2];

if (!rawUrl) {
  console.error('Usage: node scripts/set-backend-url.mjs <https://your-service.onrender.com>');
  process.exit(1);
}

let url = rawUrl.trim().replace(/\/+$/, '');

if (!url.startsWith('https://')) {
  console.error('Error: Backend URL must use HTTPS (start with https://). Received:', url);
  process.exit(1);
}

const backgroundPath = path.resolve(__dirname, '../extension/background.js');
const manifestPath = path.resolve(__dirname, '../extension/manifest.json');

// 1. Update background.js
let backgroundContent = fs.readFileSync(backgroundPath, 'utf8');
const backendUrlRegex = /const\s+BACKEND_URL\s*=\s*['"][^'"]*['"];/;
if (!backendUrlRegex.test(backgroundContent)) {
  console.error('Error: Could not find const BACKEND_URL declaration in background.js');
  process.exit(1);
}
backgroundContent = backgroundContent.replace(backendUrlRegex, `const BACKEND_URL = '${url}';`);
fs.writeFileSync(backgroundPath, backgroundContent, 'utf8');
console.log(`Updated ${backgroundPath} -> BACKEND_URL = '${url}'`);

// 2. Update manifest.json
let manifestContent = fs.readFileSync(manifestPath, 'utf8');
const manifest = JSON.parse(manifestContent);

if (!Array.isArray(manifest.host_permissions)) {
  console.error('Error: manifest.json is missing host_permissions array.');
  process.exit(1);
}

let updated = false;
manifest.host_permissions = manifest.host_permissions.map((perm) => {
  if (perm.includes('leetcode.com')) {
    return perm;
  }
  updated = true;
  return `${url}/*`;
});

if (!updated) {
  manifest.host_permissions.push(`${url}/*`);
}

fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(`Updated ${manifestPath} -> host_permissions with '${url}/*'`);
console.log('Successfully updated backend URL across Chrome extension!');
