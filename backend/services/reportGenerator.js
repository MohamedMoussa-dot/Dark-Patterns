import { dbOperations } from '../db/database.js';
import { writeFileSync } from 'fs';
import { join } from 'path';

/**
 * Escape HTML entities to prevent XSS attacks
 * @param {string} text - Text to escape
 * @returns {string} Escaped text
 */
function escapeHtml(text) {
  if (typeof text !== 'string') return String(text);
  const map = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;'
  };
  return text.replace(/[&<>"']/g, m => map[m]);
}

/**
 * Save analysis results to database
 * @param {object} analysisResult - Result from analyzeWebsite
 * @returns {object} Database IDs
 */
export function saveToDatabase(analysisResult) {
  try {
    const { url, detections, summary, screenshot } = analysisResult;

    // Always create a new website entry for each analysis
    // This ensures each analysis gets a unique site_id, even for the same URL
    const lastInsertId = dbOperations.insertWebsite.run(url, 'analyzed', new Date().toISOString(), screenshot || null, null);
    
    if (!lastInsertId) {
      throw new Error(`Failed to insert website record for ${url}`);
    }
    
    // Get the full website record using the ID
    const website = dbOperations.getWebsiteById.get(lastInsertId);
    
    if (!website || !website.id) {
      throw new Error(`Failed to retrieve website record for ${url}`);
    }

    // Insert detections
    detections.forEach(detection => {
      dbOperations.insertDetection.run(
        website.id,
        detection.type,
        detection.category,
        detection.snippet,
        detection.confidence || 0.8,
        detection.severity
      );
    });

    // Insert report
    dbOperations.insertReport.run(
      website.id,
      summary.score,
      summary.totalPatterns,
      summary.riskLevel
    );

    console.log(`Saved analysis results for ${url} to database`);

    return {
      websiteId: website.id,
      detectionsCount: detections.length,
    };

  } catch (error) {
    console.error('Error saving to database:', error.message);
    throw error;
  }
}

/**
 * Generate JSON report
 * @param {object} analysisResult - Result from analyzeWebsite
 * @param {string} outputPath - Path to save JSON report
 */
export function generateJSONReport(analysisResult, outputPath) {
  try {
    // Default: persist a minimal, thesis-friendly report (avoid saving heavy debug stats).
    // If you ever need the extra fields again, extend this with an option flag.
    const report = {
      url: analysisResult.url,
      timestamp: analysisResult.timestamp,
      category: analysisResult.category || '',
      metadata: analysisResult.metadata,
      detections: analysisResult.detections,
      detectionsByCategory: analysisResult.detectionsByCategory,
      screenshot: analysisResult.screenshot || null,
      summary: analysisResult.summary,
      // Intentionally omitted:
      // - stats (ctas/forms/cookies + domAnalysis + visualAnalysis)
      // - any other large scraped payloads
      generatedAt: new Date().toISOString(),
      version: '1.0',
    };

    writeFileSync(outputPath, JSON.stringify(report, null, 2));
    console.log(`JSON report saved to ${outputPath}`);

  } catch (error) {
    console.error('Error generating JSON report:', error.message);
    throw error;
  }
}

/**
 * Generate HTML report
 * @param {object} analysisResult - Result from analyzeWebsite
 * @returns {string} HTML content
 */
export function generateHTMLReport(analysisResult) {
  const { url, detections, summary, timestamp } = analysisResult;

  const riskColors = {
    critical: '#dc2626',
    high: '#ea580c',
    medium: '#f59e0b',
    low: '#84cc16',
    safe: '#10b981',
  };

  const riskColor = riskColors[summary.riskLevel] || '#6b7280';

  let html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Dark Pattern Analysis Report - ${escapeHtml(url)}</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      max-width: 1200px;
      margin: 0 auto;
      padding: 20px;
      background: #f3f4f6;
    }
    .header {
      background: white;
      padding: 30px;
      border-radius: 8px;
      margin-bottom: 20px;
      box-shadow: 0 1px 3px rgba(0,0,0,0.1);
    }
    h1 { margin: 0 0 10px 0; color: #111827; }
    .url { color: #6b7280; word-break: break-all; }
    .summary {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 20px;
      margin-bottom: 20px;
    }
    .card {
      background: white;
      padding: 20px;
      border-radius: 8px;
      box-shadow: 0 1px 3px rgba(0,0,0,0.1);
    }
    .card h3 {
      margin: 0 0 10px 0;
      color: #6b7280;
      font-size: 14px;
      text-transform: uppercase;
    }
    .card .value {
      font-size: 32px;
      font-weight: bold;
      color: #111827;
    }
    .risk-badge {
      display: inline-block;
      padding: 4px 12px;
      border-radius: 12px;
      font-size: 18px;
      font-weight: bold;
      text-transform: uppercase;
      color: white;
      background: ${riskColor};
    }
    .detections {
      background: white;
      padding: 30px;
      border-radius: 8px;
      box-shadow: 0 1px 3px rgba(0,0,0,0.1);
    }
    .detection {
      border-left: 4px solid #3b82f6;
      padding: 15px;
      margin-bottom: 15px;
      background: #f9fafb;
    }
    .detection.high { border-left-color: #dc2626; }
    .detection.medium { border-left-color: #f59e0b; }
    .detection.low { border-left-color: #84cc16; }
    .detection h4 {
      margin: 0 0 5px 0;
      color: #111827;
    }
    .detection .category {
      display: inline-block;
      padding: 2px 8px;
      background: #e5e7eb;
      border-radius: 4px;
      font-size: 12px;
      margin-right: 8px;
    }
    .detection .severity {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 12px;
      color: white;
    }
    .severity.high { background: #dc2626; }
    .severity.medium { background: #f59e0b; }
    .severity.low { background: #84cc16; }
    .snippet {
      background: white;
      padding: 10px;
      border-radius: 4px;
      margin-top: 10px;
      font-family: monospace;
      font-size: 14px;
      color: #374151;
    }
    .footer {
      text-align: center;
      color: #6b7280;
      margin-top: 30px;
      font-size: 14px;
    }
  </style>
</head>
<body>
  <div class="header">
    <h1>Dark Pattern Analysis Report</h1>
    <div class="url">${escapeHtml(url)}</div>
    <div style="margin-top: 10px; color: #6b7280;">
      Generated: ${escapeHtml(new Date(timestamp).toLocaleString())}
    </div>
  </div>

  <div class="summary">
    <div class="card">
      <h3>Risk Level</h3>
      <div class="risk-badge">${escapeHtml(summary.riskLevel)}</div>
    </div>
    <div class="card">
      <h3>Score</h3>
      <div class="value">${escapeHtml(String(summary.score))}/100</div>
    </div>
    <div class="card">
      <h3>Patterns Found</h3>
      <div class="value">${escapeHtml(String(summary.totalPatterns))}</div>
    </div>
  </div>

  <div class="detections">
    <h2>Detected Dark Patterns</h2>
`;

  if (detections.length === 0) {
    html += '<p style="color: #10b981; font-size: 18px;">✓ No dark patterns detected! This website appears to be safe.</p>';
  } else {
    detections.forEach(detection => {
      html += `
    <div class="detection ${escapeHtml(detection.severity || '')}">
      <h4>${escapeHtml(detection.type || '')}</h4>
      <span class="category">${escapeHtml(detection.category || '')}</span>
      <span class="severity ${escapeHtml(detection.severity || '')}">${escapeHtml(detection.severity || '')} severity</span>
      <p>${escapeHtml(detection.description || '')}</p>
      <div class="snippet">
        <strong>Example:</strong><br>
        "${escapeHtml(detection.snippet || '')}"
      </div>
    </div>
`;
    });
  }

  html += `
  </div>

  <div class="footer">
    Dark Pattern Detector v1.0<br>
    This report is for educational and research purposes.
  </div>
</body>
</html>
`;

  return html;
}

/**
 * Get statistics from database
 * @returns {object} Statistics
 */
export function getStatistics() {
  try {
    const patternStats = dbOperations.getPatternStats.all();
    const siteCountResult = dbOperations.getSiteCount.get();
    const detectionCountResult = dbOperations.getDetectionCount.get();
    const siteCount = siteCountResult?.count || 0;
    const detectionCount = detectionCountResult?.count || 0;
    const allReports = dbOperations.getAllReports.all();

    // Calculate risk distribution
    const riskDistribution = {};
    allReports.forEach(report => {
      riskDistribution[report.risk_level] = (riskDistribution[report.risk_level] || 0) + 1;
    });

    return {
      totalSites: siteCount,
      totalDetections: detectionCount,
      patternStats,
      riskDistribution,
      averageScore: allReports.reduce((sum, r) => sum + r.score, 0) / (allReports.length || 1),
    };

  } catch (error) {
    console.error('Error getting statistics:', error.message);
    return null;
  }
}

