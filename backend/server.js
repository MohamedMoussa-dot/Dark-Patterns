import express from 'express';
import bodyParser from 'body-parser';
import path from 'path';
import { fileURLToPath } from 'url';
import sitesRouter from './routes/sites.js';
import { dbOperations } from './db/database.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

// Middleware
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, '../frontend/public')));

// View engine setup
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '../frontend/views'));

// Routes
app.use('/api', sitesRouter);

// Home page - Dashboard
app.get('/', (req, res) => {
  try {
    const recentReports = dbOperations.getAllReports.all().slice(0, 10);
    const patternStats = dbOperations.getPatternStats.all();
    const siteCount = dbOperations.getSiteCount.get().count;
    const detectionCount = dbOperations.getDetectionCount.get().count;

    res.render('index', {
      recentReports,
      patternStats,
      siteCount,
      detectionCount,
    });
  } catch (error) {
    console.error('Error rendering dashboard:', error);
    res.status(500).send('Error loading dashboard');
  }
});

// Report detail page
app.get('/report/:id', (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id) || id <= 0) {
      return res.status(400).send('Invalid site ID');
    }
    
    const websites = dbOperations.getAllWebsites.all();
    const website = websites.find(w => w.id === id);
    const detections = dbOperations.getDetectionsBySiteId.all(id);
    const report = dbOperations.getReportBySiteId.get(id);

    if (!website || !report) {
      return res.status(404).send('Report not found');
    }

    res.render('report', {
      website,
      detections,
      report,
    });
  } catch (error) {
    console.error('Error rendering report:', error);
    res.status(500).send('Error loading report');
  }
});

// About page
app.get('/about', (req, res) => {
  res.render('about');
});

// Error handling
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).send('Something went wrong!');
});

// Start server
const HOST = process.env.HOST || '127.0.0.1';
const BASE_PORT = Number.parseInt(process.env.PORT || '3000', 10);
const MAX_PORT_TRIES = Number.parseInt(process.env.PORT_TRIES || '10', 10);

function startServer(port, remainingTries) {
  const server = app.listen(port, HOST, () => {
    console.log(`
╔════════════════════════════════════════════════╗
║   Dark Pattern Detector Server                 ║
║   Running on http://${HOST}:${port}              ║
╚════════════════════════════════════════════════╝
    `);
  });

  server.on('error', (err) => {
    // On Windows, some ports (incl. 3000) can be excluded/reserved and throw EACCES.
    // Also retry if the port is already taken.
    if ((err?.code === 'EACCES' || err?.code === 'EADDRINUSE') && remainingTries > 0) {
      const nextPort = port + 1;
      console.warn(`[server] ${err.code} on ${HOST}:${port}. Retrying on ${HOST}:${nextPort}...`);
      startServer(nextPort, remainingTries - 1);
      return;
    }

    console.error('[server] Failed to start:', err);
    console.error(`[server] Try setting a different port, e.g. PowerShell: $env:PORT=3001; npm start`);
    process.exit(1);
  });

  return server;
}

startServer(Number.isFinite(BASE_PORT) ? BASE_PORT : 3000, MAX_PORT_TRIES);

export default app;

