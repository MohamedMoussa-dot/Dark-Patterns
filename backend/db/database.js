import initSqlJs from 'sql.js';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { readFileSync, writeFileSync, existsSync } from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const dbPath = join(__dirname, 'darkpatterns.db');

// Initialize SQL.js
let SQL;
let db;

async function initDatabase() {
  SQL = await initSqlJs();
  
  // Load existing database or create new one
  if (existsSync(dbPath)) {
    const buffer = readFileSync(dbPath);
    db = new SQL.Database(buffer);
  } else {
    db = new SQL.Database();
  }

db.run(`
    CREATE TABLE IF NOT EXISTS websites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL,
      status TEXT DEFAULT 'pending',
      lastAnalyzed DATETIME,
      screenshot_path TEXT,
      analysis_duration INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS detections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      site_id INTEGER NOT NULL,
      pattern TEXT NOT NULL,
      category TEXT,
      snippet TEXT,
      confidence REAL DEFAULT 1.0,
      severity TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (site_id) REFERENCES websites(id) ON DELETE CASCADE
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      site_id INTEGER NOT NULL,
      score INTEGER DEFAULT 0,
      total_patterns INTEGER DEFAULT 0,
      risk_level TEXT,
      date DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (site_id) REFERENCES websites(id) ON DELETE CASCADE
    );
  `);

  db.run('CREATE INDEX IF NOT EXISTS idx_detections_site_id ON detections(site_id);');
  db.run('CREATE INDEX IF NOT EXISTS idx_reports_site_id ON reports(site_id);');

  // Migration: Add missing columns if they don't exist
  // Check table schema first using PRAGMA
  try {
    const stmt = db.prepare("PRAGMA table_info(websites)");
    const tableInfo = [];
    while (stmt.step()) {
      tableInfo.push(stmt.getAsObject());
    }
    stmt.free();
    
    const columnNames = tableInfo.map(col => col.name);
    
    // Add screenshot_path if missing
    if (!columnNames.includes('screenshot_path')) {
      db.run('ALTER TABLE websites ADD COLUMN screenshot_path TEXT;');
      console.log('Migration: Added screenshot_path column');
    }
    
    // Add analysis_duration if missing
    if (!columnNames.includes('analysis_duration')) {
      db.run('ALTER TABLE websites ADD COLUMN analysis_duration INTEGER;');
      console.log('Migration: Added analysis_duration column');
    }
  } catch (e) {
    console.warn('Migration warning:', e.message);
    // Try to add columns anyway (they might already exist)
    try {
      db.run('ALTER TABLE websites ADD COLUMN screenshot_path TEXT;');
    } catch (e2) {
      // Ignore if column already exists
    }
    try {
      db.run('ALTER TABLE websites ADD COLUMN analysis_duration INTEGER;');
    } catch (e2) {
      // Ignore if column already exists
    }
  }

  saveDatabase();
}

// Save database to file
function saveDatabase() {
  if (db) {
    const data = db.export();
    const buffer = Buffer.from(data);
    writeFileSync(dbPath, buffer);
  }
}

// Helper function to run a query and return results
function runQuery(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const results = [];
  while (stmt.step()) {
    results.push(stmt.getAsObject());
  }
  stmt.free();
  saveDatabase();
  return results;
}

// Helper function to get a single row
function getOne(sql, params = []) {
  const results = runQuery(sql, params);
  return results.length > 0 ? results[0] : null;
}

// Helper function to get all rows
function getAll(sql, params = []) {
  return runQuery(sql, params);
}

// Helper function to run a statement (INSERT, UPDATE, DELETE)
function run(sql, params = []) {
  db.run(sql, params);
  saveDatabase();
  return { changes: db.getRowsModified() };
}

// Helper function to run an INSERT and return the last insert ID
function runInsert(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  stmt.step();
  stmt.free();
  
  // Get the last insert rowid immediately after the insert
  const idStmt = db.prepare('SELECT last_insert_rowid() as id');
  idStmt.step();
  const result = idStmt.getAsObject();
  idStmt.free();
  
  saveDatabase();
  return result ? result.id : null;
}

// Database operations
export const dbOperations = {
  // Websites
  insertWebsite: {
    run: (url, status, lastAnalyzed, screenshotPath = null, duration = null) => {
      try {
        // Always insert a new website entry (no OR IGNORE) to allow multiple entries per URL
        // Returns the last insert ID directly
        const lastId = runInsert('INSERT INTO websites (url, status, lastAnalyzed, screenshot_path, analysis_duration) VALUES (?, ?, ?, ?, ?)', 
          [url, status, lastAnalyzed, screenshotPath, duration]);
        return lastId;
      } catch (e) {
        console.error('Insert error:', e);
        throw e;
      }
    }
  },
  
  getWebsiteByUrl: {
    get: (url) => getOne('SELECT * FROM websites WHERE url = ?', [url])
  },
  
  getWebsiteById: {
    get: (id) => getOne('SELECT * FROM websites WHERE id = ?', [id])
  },
  
  getAllWebsites: {
    all: () => getAll('SELECT * FROM websites ORDER BY lastAnalyzed DESC')
  },
  
  updateWebsiteStatus: {
    run: (status, lastAnalyzed, id, screenshotPath = null, duration = null) => 
      run('UPDATE websites SET status = ?, lastAnalyzed = ?, screenshot_path = ?, analysis_duration = ? WHERE id = ?', 
        [status, lastAnalyzed, screenshotPath, duration, id])
  },

  // Detections
  insertDetection: {
    run: (site_id, pattern, category, snippet, confidence, severity) => {
      run('INSERT INTO detections (site_id, pattern, category, snippet, confidence, severity) VALUES (?, ?, ?, ?, ?, ?)', 
        [site_id, pattern, category, snippet, confidence, severity]);
    }
  },
  
  getDetectionsBySiteId: {
    all: (siteId) => getAll('SELECT * FROM detections WHERE site_id = ?', [siteId])
  },
  
  getAllDetections: {
    all: () => getAll('SELECT * FROM detections')
  },

  // Reports
  insertReport: {
    run: (site_id, score, total_patterns, risk_level) => {
      run('INSERT INTO reports (site_id, score, total_patterns, risk_level) VALUES (?, ?, ?, ?)', 
        [site_id, score, total_patterns, risk_level]);
    }
  },
  
  getReportBySiteId: {
    get: (siteId) => getOne('SELECT * FROM reports WHERE site_id = ? ORDER BY date DESC LIMIT 1', [siteId])
  },
  
  getAllReports: {
    all: () => getAll('SELECT r.*, w.url FROM reports r JOIN websites w ON r.site_id = w.id ORDER BY r.date DESC')
  },

  // Statistics
  getPatternStats: {
    all: () => getAll(`
      SELECT pattern, category, COUNT(*) as count 
      FROM detections 
      GROUP BY pattern, category 
      ORDER BY count DESC
    `)
  },

  getSiteCount: {
    get: () => getOne('SELECT COUNT(*) as count FROM websites')
  },
  
  getDetectionCount: {
    get: () => getOne('SELECT COUNT(*) as count FROM detections')
  },
};

// Initialize the database
await initDatabase();

export default db;
