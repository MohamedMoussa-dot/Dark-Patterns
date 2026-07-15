/**
 * Local Test Server for Dark Pattern Detector
 * Serves mock HTML pages with various dark patterns for testing
 * 
 * Usage: node backend/test-server.js
 * Optional: set PORT (default 8080), e.g. $env:PORT=8081; node backend/test-server.js
 * Then test with: http://localhost:<PORT>/ (index lists pages)
 */

import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 8080;

// Serve static files from test-pages directory
const testPagesDir = path.join(__dirname, '..', 'tests', 'test-pages');
app.use(express.static(testPagesDir));

// Root endpoint listing all test pages
app.get('/', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>Dark Pattern Test Pages</title>
      <style>
        body { font-family: Arial, sans-serif; max-width: 800px; margin: 50px auto; padding: 20px; }
        h1 { color: #333; }
        ul { list-style: none; padding: 0; }
        li { margin: 10px 0; padding: 10px; background: #f5f5f5; border-radius: 5px; }
        a { color: #0066cc; text-decoration: none; font-weight: bold; }
        a:hover { text-decoration: underline; }
        .description { color: #666; font-size: 0.9em; margin-top: 5px; }
      </style>
    </head>
    <body>
      <h1>🧪 Dark Pattern Test Pages</h1>
      <p>Test your detector locally without hitting real websites!</p>
      <ul>
        <li>
          <a href="/fake-urgency.html">Fake Urgency</a>
          <div class="description">Contains fake urgency patterns</div>
        </li>
        <li>
          <a href="/confirmshaming.html">Confirmshaming</a>
          <div class="description">Contains confirmshaming button patterns</div>
        </li>
        <li>
          <a href="/example.html">Example (Fake Urgency + Confirmshaming)</a>
          <div class="description">Combined example: fake urgency and confirmshaming</div>
        </li>
        <li>
          <a href="/preselection.html">Preselection</a>
          <div class="description">Contains preselected checkboxes, radios, and toggles</div>
        </li>
        <li>
          <a href="/all-patterns.html">All Patterns (Comprehensive)</a>
          <div class="description">Contains multiple dark patterns for comprehensive testing</div>
        </li>
      </ul>
    </body>
    </html>
  `);
});

app.listen(PORT, () => {
  console.log(`
╔════════════════════════════════════════════════╗
║   Dark Pattern Test Server                     ║
║   Running on http://localhost:${PORT}            ║
║                                                ║
║   Visit http://localhost:${PORT} to see all      ║
║   available test pages                         ║
╚════════════════════════════════════════════════╝
  `);
});

