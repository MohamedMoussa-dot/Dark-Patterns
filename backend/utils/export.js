// Export utility functions
import { stringify } from 'csv-stringify/sync';

/**
 * Generate CSV from reports data
 * @param {Array} reports - Array of report objects
 * @returns {string} CSV string
 */
export function generateCSV(reports) {
  const rows = reports.map(report => ({
    'URL': report.url,
    'Risk Level': report.risk_level,
    'Score': report.score,
    'Total Patterns': report.total_patterns,
    'Date Analyzed': new Date(report.date).toLocaleString(),
    'Status': 'Analyzed'
  }));

  return stringify(rows, {
    header: true,
    columns: ['URL', 'Risk Level', 'Score', 'Total Patterns', 'Date Analyzed', 'Status']
  });
}

/**
 * Generate detailed CSV with all detections
 * @param {Array} reports - Array of report objects with detections
 * @returns {string} CSV string
 */
export function generateDetailedCSV(reportsWithDetections) {
  const rows = [];
  
  reportsWithDetections.forEach(({ report, detections, website }) => {
    if (detections.length === 0) {
      rows.push({
        'URL': website.url,
        'Risk Level': report.risk_level,
        'Score': report.score,
        'Date': new Date(report.date).toLocaleString(),
        'Pattern': 'None',
        'Category': 'N/A',
        'Severity': 'N/A',
        'Snippet': 'No dark patterns detected'
      });
    } else {
      detections.forEach(detection => {
        rows.push({
          'URL': website.url,
          'Risk Level': report.risk_level,
          'Score': report.score,
          'Date': new Date(report.date).toLocaleString(),
          'Pattern': detection.pattern,
          'Category': detection.category,
          'Severity': detection.severity,
          'Snippet': detection.snippet.substring(0, 200) // Limit snippet length
        });
      });
    }
  });

  return stringify(rows, {
    header: true,
    columns: ['URL', 'Risk Level', 'Score', 'Date', 'Pattern', 'Category', 'Severity', 'Snippet']
  });
}

/**
 * Generate pattern statistics CSV
 * @param {Array} patternStats - Pattern statistics
 * @returns {string} CSV string
 */
export function generatePatternStatsCSV(patternStats) {
  const rows = patternStats.map(stat => ({
    'Pattern': stat.pattern,
    'Count': stat.count,
    'Percentage': `${((stat.count / patternStats.reduce((sum, s) => sum + s.count, 0)) * 100).toFixed(2)}%`
  }));

  return stringify(rows, {
    header: true,
    columns: ['Pattern', 'Count', 'Percentage']
  });
}

