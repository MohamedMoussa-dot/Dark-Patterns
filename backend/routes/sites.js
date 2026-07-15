import express from 'express';
import { analyzeWebsite, batchAnalyze } from '../services/detector.js';
import { saveToDatabase, generateJSONReport, generateHTMLReport, getStatistics } from '../services/reportGenerator.js';
import { dbOperations } from '../db/database.js';
import { generateCSV, generateDetailedCSV, generatePatternStatsCSV } from '../utils/export.js';
import { join } from 'path';
import { mkdirSync, existsSync } from 'fs';

const router = express.Router();

function isPrivateHost(hostname) {
  return (
    hostname === 'localhost' ||
    hostname.startsWith('127.') ||
    hostname.startsWith('192.168.') ||
    hostname.startsWith('10.')
  );
}

function isLocalAllowed(parsedUrl) {
  const port = parsedUrl.port || (parsedUrl.protocol === 'https:' ? '443' : '80');
  const allowLocalhostEnv = process.env.ALLOW_LOCALHOST === 'true';
  const allowLocalhostPorts = new Set(['8080', '5500', '3000']);
  const isDev = process.env.NODE_ENV !== 'production';
  return allowLocalhostEnv || allowLocalhostPorts.has(port) || isDev;
}

// Ensure results directory exists
const resultsDir = join(process.cwd(), 'data', 'results');
if (!existsSync(resultsDir)) {
  mkdirSync(resultsDir, { recursive: true });
}

/**
 * POST /api/analyze
 * Analyze a single website
 */
router.post('/analyze', async (req, res) => {
  try {
    const { url } = req.body;

    if (!url) {
      return res.status(400).json({ 
        success: false,
        error: 'URL is required',
        message: 'Please provide a valid URL to analyze'
      });
    }

    // Validate URL format
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch {
      return res.status(400).json({ 
        success: false,
        error: 'Invalid URL format',
        message: 'Please enter a valid URL including http:// or https://'
      });
    }

    // Validate protocol
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid protocol',
        message: 'Only HTTP and HTTPS protocols are supported'
      });
    }

    // Check for localhost/private IPs (security)
    // Allow localhost:8080 for local testing (test server)
    const hostname = parsedUrl.hostname.toLowerCase();
    const allowLocalhost = isLocalAllowed(parsedUrl);

    if (!allowLocalhost && isPrivateHost(hostname)) {
      return res.status(400).json({
        success: false,
        error: 'Local addresses not allowed',
        message: 'Cannot analyze local or private network addresses'
      });
    }

    console.log(`API: Analyzing ${url}`);

    // Analyze the website
    const result = await analyzeWebsite(url);

    // Save to database
    const dbResult = saveToDatabase(result);

    // Save JSON report
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `${new URL(url).hostname}_${timestamp}.json`;
    const filepath = join(resultsDir, filename);
    generateJSONReport(result, filepath);

    res.json({
      success: true,
      result,
      saved: {
        database: dbResult,
        report: filepath,
      },
    });

  } catch (error) {
    console.error('Error in /api/analyze:', error);
    
    // Provide user-friendly error messages
    let message = 'An unexpected error occurred during analysis';
    if (error.message.includes('timeout')) {
      message = 'The website took too long to respond. Please try again.';
    } else if (error.message.includes('net::ERR')) {
      message = 'Could not reach the website. Please check the URL and try again.';
    } else if (error.message.includes('403') || error.message.includes('forbidden')) {
      message = 'Access to the website was forbidden. The site may be blocking automated access.';
    } else if (error.message.includes('404')) {
      message = 'The website was not found. Please check the URL.';
    }
    
    res.status(500).json({ 
      success: false,
      error: 'Analysis failed',
      message,
      details: error.message
    });
  }
});

/**
 * POST /api/batch-analyze
 * Analyze multiple websites
 */
router.post('/batch-analyze', async (req, res) => {
  try {
    const { urls } = req.body;

    if (!urls || !Array.isArray(urls) || urls.length === 0) {
      return res.status(400).json({ error: 'URLs array is required' });
    }

    // Validate URLs and filter out invalid ones
    const validUrls = [];
    const invalidUrls = [];
    
    for (const url of urls) {
      try {
        const parsedUrl = new URL(url);
        const hostname = parsedUrl.hostname.toLowerCase();
        const allowLocalhost = isLocalAllowed(parsedUrl);
        
        // Check protocol
        if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
          invalidUrls.push({ url, reason: 'Invalid protocol' });
          continue;
        }
        
        // Check for localhost/private IPs
        if (!allowLocalhost && isPrivateHost(hostname)) {
          invalidUrls.push({ url, reason: 'Local addresses not allowed' });
          continue;
        }
        
        validUrls.push(url);
      } catch {
        invalidUrls.push({ url, reason: 'Invalid URL format' });
      }
    }

    if (validUrls.length === 0) {
      return res.status(400).json({ 
        error: 'No valid URLs found',
        invalidUrls 
      });
    }

    if (invalidUrls.length > 0) {
      console.warn(`Warning: ${invalidUrls.length} invalid URLs filtered out`);
    }

    console.log(`API: Batch analyzing ${validUrls.length} websites`);

    const results = await batchAnalyze(validUrls);

    // Save each result
    results.forEach(result => {
      if (!result.error) {
        saveToDatabase(result);
      }
    });

    res.json({
      success: true,
      results,
      summary: {
        total: validUrls.length,
        successful: results.filter(r => !r.error).length,
        failed: results.filter(r => r.error).length,
      },
      invalidUrls: invalidUrls.length > 0 ? invalidUrls : undefined,
    });

  } catch (error) {
    console.error('Error in /api/batch-analyze:', error);
    res.status(500).json({ 
      error: 'Batch analysis failed', 
      message: error.message 
    });
  }
});

/**
 * GET /api/sites
 * Get all analyzed websites
 */
router.get('/sites', (req, res) => {
  try {
    const sites = dbOperations.getAllWebsites.all();
    res.json({ success: true, sites });
  } catch (error) {
    console.error('Error in /api/sites:', error);
    res.status(500).json({ error: 'Failed to fetch sites' });
  }
});

/**
 * GET /api/sites/:id
 * Get details of a specific website
 */
router.get('/sites/:id', (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id) || id <= 0) {
      return res.status(400).json({
        success: false,
        error: 'Invalid site ID',
        message: 'Site ID must be a positive integer'
      });
    }

    const detections = dbOperations.getDetectionsBySiteId.all(id);
    const report = dbOperations.getReportBySiteId.get(id);

    res.json({
      success: true,
      detections,
      report,
    });
  } catch (error) {
    console.error('Error in /api/sites/:id:', error);
    res.status(500).json({ error: 'Failed to fetch site details' });
  }
});

/**
 * GET /api/reports
 * Get all reports
 */
router.get('/reports', (req, res) => {
  try {
    const reports = dbOperations.getAllReports.all();
    res.json({ success: true, reports });
  } catch (error) {
    console.error('Error in /api/reports:', error);
    res.status(500).json({ error: 'Failed to fetch reports' });
  }
});

/**
 * GET /api/statistics
 * Get overall statistics
 */
router.get('/statistics', (req, res) => {
  try {
    const stats = getStatistics();
    res.json({ success: true, statistics: stats });
  } catch (error) {
    console.error('Error in /api/statistics:', error);
    res.status(500).json({ error: 'Failed to fetch statistics' });
  }
});

/**
 * GET /api/report/:id/html
 * Get HTML report for a specific site
 */
router.get('/report/:id/html', (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id) || id <= 0) {
      return res.status(400).json({
        success: false,
        error: 'Invalid site ID',
        message: 'Site ID must be a positive integer'
      });
    }

    const website = dbOperations.getAllWebsites.all().find(w => w.id === id);
    const detections = dbOperations.getDetectionsBySiteId.all(id);
    const report = dbOperations.getReportBySiteId.get(id);

    if (!website || !report) {
      return res.status(404).json({ error: 'Report not found' });
    }

    // Reconstruct analysis result for HTML generation
    const analysisResult = {
      url: website.url,
      timestamp: report.date,
      detections: detections.map(d => ({
        type: d.pattern,
        category: d.category,
        snippet: d.snippet,
        severity: d.severity,
        confidence: d.confidence,
        description: '',
      })),
      summary: {
        totalPatterns: report.total_patterns,
        score: report.score,
        riskLevel: report.risk_level,
      },
    };

    const html = generateHTMLReport(analysisResult);
    res.send(html);

  } catch (error) {
    console.error('Error in /api/report/:id/html:', error);
    res.status(500).json({ error: 'Failed to generate HTML report' });
  }
});

/**
 * GET /api/report/:id/pdf
 * Generate PDF report for a specific site
 */
router.get('/report/:id/pdf', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id) || id <= 0) {
      return res.status(400).json({
        success: false,
        error: 'Invalid site ID',
        message: 'Site ID must be a positive integer'
      });
    }

    const website = dbOperations.getAllWebsites.all().find(w => w.id === id);
    const detections = dbOperations.getDetectionsBySiteId.all(id);
    const report = dbOperations.getReportBySiteId.get(id);

    if (!website || !report) {
      return res.status(404).json({ error: 'Report not found' });
    }

    // Reconstruct analysis result for HTML generation
    const analysisResult = {
      url: website.url,
      timestamp: report.date,
      detections: detections.map(d => ({
        type: d.pattern,
        category: d.category,
        snippet: d.snippet,
        severity: d.severity,
        confidence: d.confidence,
      })),
      summary: {
        totalPatterns: report.total_patterns,
        score: report.score,
        riskLevel: report.risk_level,
      },
    };

    const html = generateHTMLReport(analysisResult);
    
    // Use puppeteer to convert HTML to PDF
    const puppeteer = await import('puppeteer');
    const browser = await puppeteer.launch({ headless: 'new' });
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'networkidle0' });
    
    const pdf = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: {
        top: '20mm',
        right: '15mm',
        bottom: '20mm',
        left: '15mm'
      }
    });
    
    await browser.close();
    
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="dark-pattern-report-${website.url.replace(/[^a-z0-9]/gi, '-')}.pdf"`);
    res.send(pdf);

  } catch (error) {
    console.error('Error in /api/report/:id/pdf:', error);
    res.status(500).json({ error: 'Failed to generate PDF report' });
  }
});

/**
 * GET /api/export/csv
 * Export all reports as CSV
 */
router.get('/export/csv', (req, res) => {
  try {
    const reports = dbOperations.getAllReports.all();
    const csv = generateCSV(reports);
    
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="dark-pattern-reports-${new Date().toISOString().split('T')[0]}.csv"`);
    res.send(csv);
  } catch (error) {
    console.error('Error in /api/export/csv:', error);
    res.status(500).json({ error: 'Failed to export CSV' });
  }
});

/**
 * GET /api/export/csv-detailed
 * Export detailed reports with all detections as CSV
 */
router.get('/export/csv-detailed', (req, res) => {
  try {
    const reports = dbOperations.getAllReports.all();
    const websites = dbOperations.getAllWebsites.all();
    
    const reportsWithDetections = reports.map(report => {
      const website = websites.find(w => w.id === report.site_id);
      const detections = dbOperations.getDetectionsBySiteId.all(report.site_id);
      return { report, detections, website };
    });
    
    const csv = generateDetailedCSV(reportsWithDetections);
    
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="dark-pattern-detailed-${new Date().toISOString().split('T')[0]}.csv"`);
    res.send(csv);
  } catch (error) {
    console.error('Error in /api/export/csv-detailed:', error);
    res.status(500).json({ error: 'Failed to export detailed CSV' });
  }
});

/**
 * GET /api/export/csv-patterns
 * Export pattern statistics as CSV
 */
router.get('/export/csv-patterns', (req, res) => {
  try {
    const patternStats = dbOperations.getPatternStats.all();
    const csv = generatePatternStatsCSV(patternStats);
    
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="pattern-statistics-${new Date().toISOString().split('T')[0]}.csv"`);
    res.send(csv);
  } catch (error) {
    console.error('Error in /api/export/csv-patterns:', error);
    res.status(500).json({ error: 'Failed to export pattern statistics CSV' });
  }
});

/**
 * GET /api/export/json
 * Export all data as JSON
 */
router.get('/export/json', (req, res) => {
  try {
    const reports = dbOperations.getAllReports.all();
    const websites = dbOperations.getAllWebsites.all();
    const patternStats = dbOperations.getPatternStats.all();
    
    const exportData = {
      exportDate: new Date().toISOString(),
      summary: {
        totalReports: reports.length,
        totalWebsites: websites.length,
        totalPatterns: patternStats.reduce((sum, p) => sum + p.count, 0)
      },
      reports: reports.map(report => {
        const website = websites.find(w => w.id === report.site_id);
        const detections = dbOperations.getDetectionsBySiteId.all(report.site_id);
        return {
          ...report,
          url: website?.url,
          detections
        };
      }),
      patternStatistics: patternStats
    };
    
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="dark-pattern-export-${new Date().toISOString().split('T')[0]}.json"`);
    res.json(exportData);
  } catch (error) {
    console.error('Error in /api/export/json:', error);
    res.status(500).json({ error: 'Failed to export JSON' });
  }
});

export default router;

