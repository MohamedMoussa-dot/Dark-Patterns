

import { analyzeWebsite } from './services/detector.js';
import { saveToDatabase, generateJSONReport } from './services/reportGenerator.js';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
// Project root is one level up from backend directory
const PROJECT_ROOT = join(__dirname, '..');

const args = process.argv.slice(2);

function showHelp() {
  console.log(`
Dataset Analysis Tool - Test your detector on real websites

Usage:
  node backend/dataset-analysis.js <dataset-file> [options]

Options:
  --no-save           Don't save to database
  --output <dir>      Output directory (default: data/dataset-results)
  --delay <ms>        Delay between requests in ms (default: 3000)
  --limit <n>         Only analyze first N websites
  --thesis            ALSO generate a thesis LaTeX sites table (default: off)

Examples:
  node backend/dataset-analysis.js data/websites-dataset.json
  node backend/dataset-analysis.js data/websites-dataset.json --limit 5
  node backend/dataset-analysis.js data/websites-dataset.json --delay 5000
`);
}

if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
  showHelp();
  process.exit(0);
}

// Parse arguments
const datasetFile = args[0];
const options = {
  save: !args.includes('--no-save'),
  outputDir: args.includes('--output') ? args[args.indexOf('--output') + 1] : join(PROJECT_ROOT, 'data', 'dataset-results'),
  delay: args.includes('--delay') ? parseInt(args[args.indexOf('--delay') + 1]) : 3000,
  limit: args.includes('--limit') ? parseInt(args[args.indexOf('--limit') + 1]) : Infinity,
  thesis: args.includes('--thesis'),
};

// Ensure output directory exists
if (!existsSync(options.outputDir)) {
  mkdirSync(options.outputDir, { recursive: true });
}

/**
 * Load dataset from file
 */
function loadDataset(filepath) {
  try {
    const content = readFileSync(filepath, 'utf-8');
    const data = JSON.parse(content);
    
    // Support different formats
    // 1) ["https://...", ...]
    if (Array.isArray(data)) {
      if (data.length === 0) return [];
      if (typeof data[0] === 'string') {
        return data.map(url => ({ url }));
      }
      if (typeof data[0] === 'object' && data[0]?.url) {
        return data.map(s => ({ url: s.url, category: s.category || '' }));
      }
      throw new Error('Invalid dataset array format. Expected array of URLs or array of {url, category?}.');
    }

    // 2) { urls: ["https://...", ...], category?: "..." }
    if (data.urls && Array.isArray(data.urls)) {
      const defaultCategory = data.category || '';
      return data.urls.map(url => ({ url, category: defaultCategory }));
    }

    // 3) { sites: [{url, category?}, ...], name?, description? }
    if (data.sites && Array.isArray(data.sites)) {
      return data.sites.map(s => ({ url: s.url, category: s.category || '' }));
    } else {
      throw new Error('Invalid dataset format. Expected array, {urls: []}, or {sites: [{url, category?}]}.');
    }
  } catch (error) {
    console.error(`Error loading dataset: ${error.message}`);
    process.exit(1);
  }
}

/**
 * Calculate aggregate statistics
 */
function calculateAggregateStats(results) {
  const validResults = results.filter(r => !r.error);
  
  if (validResults.length === 0) {
    return {
      totalAnalyzed: results.length,
      successful: 0,
      failed: results.length,
      patterns: {},
      avgScore: 0,
      avgPatternsPerSite: 0,
      riskDistribution: {},
    };
  }
  
  // Pattern frequency
  const patternCounts = {};
  validResults.forEach(result => {
    result.detections.forEach(detection => {
      patternCounts[detection.type] = (patternCounts[detection.type] || 0) + 1;
    });
  });
  
  // Risk level distribution
  const riskDistribution = {};
  validResults.forEach(result => {
    const risk = result.summary.riskLevel;
    riskDistribution[risk] = (riskDistribution[risk] || 0) + 1;
  });
  
  // Layer statistics
  const layerCounts = { text: 0, dom: 0, visual: 0 };
  validResults.forEach(result => {
    result.detections.forEach(detection => {
      if (detection.detectionLayer) {
        layerCounts[detection.detectionLayer] = (layerCounts[detection.detectionLayer] || 0) + 1;
      }
    });
  });
  
  // Category statistics
  const categoryCounts = {};
  validResults.forEach(result => {
    result.detections.forEach(detection => {
      categoryCounts[detection.category] = (categoryCounts[detection.category] || 0) + 1;
    });
  });
  
  // Confidence statistics
  const allConfidences = [];
  validResults.forEach(result => {
    result.detections.forEach(detection => {
      if (detection.confidence) {
        allConfidences.push(detection.confidence);
      }
    });
  });
  
  const avgConfidence = allConfidences.length > 0 
    ? allConfidences.reduce((a, b) => a + b, 0) / allConfidences.length 
    : 0;
  
  return {
    totalAnalyzed: results.length,
    successful: validResults.length,
    failed: results.filter(r => r.error).length,
    
    // Pattern statistics
    patternFrequency: patternCounts,
    totalPatternsDetected: validResults.reduce((sum, r) => sum + r.detections.length, 0),
    avgPatternsPerSite: validResults.reduce((sum, r) => sum + r.detections.length, 0) / validResults.length,
    
    // Score statistics
    // Note: Score is calculated using Impact × Likelihood model (NIST SP 800-30, OWASP Risk Rating)
    // Impact = Severity weight (high=15, medium=10, low=5)
    // Likelihood = Confidence score (0-1)
    // Score = sum of max(Impact × Likelihood) per pattern type (deduplicated)
    avgScore: validResults.reduce((sum, r) => sum + r.summary.score, 0) / validResults.length,
    minScore: Math.min(...validResults.map(r => r.summary.score)),
    maxScore: Math.max(...validResults.map(r => r.summary.score)),
    
    // Risk distribution
    riskDistribution,
    
    // Layer distribution
    layerDistribution: layerCounts,
    
    // Category distribution
    categoryDistribution: categoryCounts,
    
    // Confidence
    avgConfidence,
    minConfidence: allConfidences.length > 0 ? Math.min(...allConfidences) : 0,
    maxConfidence: allConfidences.length > 0 ? Math.max(...allConfidences) : 0,
    
    // Sites by pattern count
    sitesWithPatterns: validResults.filter(r => r.detections.length > 0).length,
    sitesWithoutPatterns: validResults.filter(r => r.detections.length === 0).length,
  };
}

/**
 * Generate dataset report
 */
function generateDatasetReport(results, stats, outputPath) {
  const report = {
    generatedAt: new Date().toISOString(),
    dataset: {
      totalSites: results.length,
      successful: stats.successful,
      failed: stats.failed,
    },
    aggregateStatistics: stats,
    siteResults: results.map(r => ({
      url: r.url,
      category: r.category || '',
      success: !r.error,
      patternsFound: r.error ? 0 : r.detections.length,
      score: r.error ? 0 : r.summary.score,
      riskLevel: r.error ? 'unknown' : r.summary.riskLevel,
      timestamp: r.timestamp,
      error: r.error || null,
    })),
  };
  
  writeFileSync(outputPath, JSON.stringify(report, null, 2));
  return report;
}

/**
 * Main execution
 */
async function main() {
  console.log('\n╔════════════════════════════════════════════════╗');
  console.log('║  Dataset Analysis Tool                         ║');
  console.log('╚════════════════════════════════════════════════╝\n');
  
  // Load dataset
  console.log(`📂 Loading dataset from: ${datasetFile}`);
  const sites = loadDataset(datasetFile);
  const sitesToAnalyze = sites.slice(0, options.limit);
  
  console.log(`✓ Loaded ${sites.length} site(s)`);
  if (options.limit < sites.length) {
    console.log(`⚠️  Limited to first ${options.limit} URLs`);
  }
  console.log(`⏱️  Delay between requests: ${options.delay}ms\n`);
  
  // Analyze each website
  const results = [];
  let completed = 0;
  
  for (const site of sitesToAnalyze) {
    const url = typeof site === 'string' ? site : site.url;
    completed++;
    console.log(`\n[${completed}/${sitesToAnalyze.length}] Analyzing: ${url}`);
    
    try {
      const result = await analyzeWebsite(url);
      result.category = site.category || '';
      results.push(result);
      
      console.log(`  ✓ Found ${result.detections.length} patterns (Score: ${result.summary.score}, Risk: ${result.summary.riskLevel})`);
      
      // Save to database if requested
      if (options.save) {
        saveToDatabase(result);
      }
      
      // Save individual report
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const hostname = new URL(url).hostname;
      const filename = `${hostname}_${timestamp}.json`;
      const filepath = join(options.outputDir, filename);
      generateJSONReport(result, filepath);
      
    } catch (error) {
      console.log(`  ❌ Error: ${error.message}`);
      results.push({
        url,
        category: site.category || '',
        error: error.message,
        timestamp: new Date().toISOString(),
      });
    }
    
    // Delay before next request
    if (completed < sitesToAnalyze.length) {
      await new Promise(resolve => setTimeout(resolve, options.delay));
    }
  }
  
  // Calculate aggregate statistics
  console.log('\n\n╔════════════════════════════════════════════════╗');
  console.log('║  Analysis Complete - Generating Report         ║');
  console.log('╚════════════════════════════════════════════════╝\n');
  
  const stats = calculateAggregateStats(results);
  
  // Print summary
  console.log(`📊 Dataset Analysis Summary\n`);
  console.log(`Total Sites Analyzed: ${stats.totalAnalyzed}`);
  console.log(`  ✓ Successful: ${stats.successful}`);
  console.log(`  ✗ Failed: ${stats.failed}\n`);
  
  console.log(`🎯 Dark Patterns Detected:`);
  console.log(`  Total Patterns: ${stats.totalPatternsDetected}`);
  console.log(`  Avg per Site: ${stats.avgPatternsPerSite.toFixed(2)}`);
  console.log(`  Sites with Patterns: ${stats.sitesWithPatterns}/${stats.successful} (${((stats.sitesWithPatterns/stats.successful)*100).toFixed(1)}%)\n`);
  
  console.log(`📈 Pattern Frequency:`);
  Object.entries(stats.patternFrequency).sort((a, b) => b[1] - a[1]).forEach(([pattern, count]) => {
    console.log(`  ${pattern}: ${count} occurrences`);
  });
  
  console.log(`\n🎲 Risk Distribution:`);
  Object.entries(stats.riskDistribution).forEach(([risk, count]) => {
    console.log(`  ${risk}: ${count} sites`);
  });
  
  console.log(`\n📊 Detection Layer Distribution:`);
  console.log(`  Text Layer: ${stats.layerDistribution.text} detections`);
  console.log(`  DOM Layer: ${stats.layerDistribution.dom} detections`);
  console.log(`  Visual Layer: ${stats.layerDistribution.visual} detections`);
  
  console.log(`\n📉 Risk Score Statistics (Impact × Likelihood):`);
  console.log(`  Average: ${stats.avgScore.toFixed(1)}/100`);
  console.log(`  Min: ${stats.minScore}/100`);
  console.log(`  Max: ${stats.maxScore}/100`);
  console.log(`  Note: Score = sum of max(Impact × Confidence) per pattern type`);
  
  console.log(`\n🎯 Confidence Statistics:`);
  console.log(`  Average: ${(stats.avgConfidence * 100).toFixed(1)}%`);
  console.log(`  Min: ${(stats.minConfidence * 100).toFixed(1)}%`);
  console.log(`  Max: ${(stats.maxConfidence * 100).toFixed(1)}%`);
  
  // Save aggregate report
  const reportPath = join(options.outputDir, `dataset-report_${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  generateDatasetReport(results, stats, reportPath);
  
  console.log(`\n📄 Detailed report saved to: ${reportPath}\n`);
  
  // Generate CSV for easy analysis
  const csvPath = join(options.outputDir, `dataset-results_${new Date().toISOString().replace(/[:.]/g, '-')}.csv`);
  const csvContent = generateCSV(results);
  writeFileSync(csvPath, csvContent);
  console.log(`📊 CSV data saved to: ${csvPath}\n`);

  // Optional: thesis-ready LaTeX table of sites (appendix)
  if (options.thesis) {
    const thesisDir = join(PROJECT_ROOT, 'data', 'thesis-reports');
    if (!existsSync(thesisDir)) {
      mkdirSync(thesisDir, { recursive: true });
    }

    const latexContent = generateLatexSitesTable(results);
    const latexTimestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const latexPath = join(thesisDir, `realworld-sites_${latexTimestamp}.tex`);
    const latexLatestPath = join(thesisDir, `realworld-sites-latest.tex`);
    writeFileSync(latexPath, latexContent, 'utf8');
    writeFileSync(latexLatestPath, latexContent, 'utf8');
    console.log(`🧾 LaTeX sites table saved to: ${latexPath}`);
    console.log(`🧾 LaTeX sites table (latest) saved to: ${latexLatestPath}\n`);
  }
}

/**
 * Generate CSV for data analysis
 * 
 * Score is calculated using Impact × Likelihood model:
 * - Impact = Severity weight (high=15, medium=10, low=5)
 * - Likelihood = Confidence score (0-1)
 * - Score = sum of max(Impact × Likelihood) per pattern type (deduplicated)
 */
function generateCSV(results) {
  let csv = 'URL,Category,Success,PatternsFound,Score,RiskLevel,FakeUrgency,Confirmshaming,Preselection,ForcedAction,Misdirection,TextLayer,DOMLayer,VisualLayer,Timestamp\n';
  
  results.forEach(result => {
    if (!result.error) {
      const patterns = {
        'Fake Urgency': 0,
        'Confirmshaming': 0,
        'Preselection': 0,
        'Forced Action': 0,
        'Misdirection': 0,
      };
      
      const layers = { text: 0, dom: 0, visual: 0 };
      
      result.detections.forEach(d => {
        patterns[d.type] = (patterns[d.type] || 0) + 1;
        if (d.detectionLayer) {
          layers[d.detectionLayer] = (layers[d.detectionLayer] || 0) + 1;
        }
      });
      
      csv += `"${result.url}","${(result.category || '').replace(/"/g, '""')}",true,${result.detections.length},${result.summary.score},${result.summary.riskLevel},${patterns['Fake Urgency']},${patterns['Confirmshaming']},${patterns['Preselection']},${patterns['Forced Action']},${patterns['Misdirection']},${layers.text},${layers.dom},${layers.visual},${result.timestamp}\n`;
    } else {
      csv += `"${result.url}","${(result.category || '').replace(/"/g, '""')}",false,0,0,error,0,0,0,0,0,0,0,0,${result.timestamp}\n`;
    }
  });
  
  return csv;
}

/**
 * Generate a thesis-ready LaTeX longtable of all analyzed sites.
 * Writes both a timestamped file and a stable "latest" file for easy \\input{} usage.
 * 
 * Score values are calculated using Impact × Likelihood model (NIST SP 800-30, OWASP Risk Rating).
 */
function generateLatexSitesTable(results) {
  const esc = (s) =>
    String(s ?? '')
      .replace(/\\/g, '\\\\')
      .replace(/&/g, '\\&')
      .replace(/%/g, '\\%')
      .replace(/_/g, '\\_')
      .replace(/#/g, '\\#')
      .replace(/\$/g, '\\$')
      .replace(/{/g, '\\{')
      .replace(/}/g, '\\}')
      .replace(/\^/g, '\\textasciicircum{}')
      .replace(/~/g, '\\textasciitilde{}');

  let tex = '';
  tex += '% Auto-generated: Real-world website list (for appendix)\n';
  tex += '\\begin{longtable}{@{}p{0.8cm}p{8.2cm}p{2.3cm}p{1.6cm}p{1.6cm}p{1.6cm}@{}}\\toprule\n';
  tex += '\\textbf{\\#} & \\textbf{URL} & \\textbf{Kategorie} & \\textbf{Patterns} & \\textbf{Score} & \\textbf{Risk} \\\\\\midrule\\endfirsthead\n';
  tex += '\\toprule\n';
  tex += '\\textbf{\\#} & \\textbf{URL} & \\textbf{Kategorie} & \\textbf{Patterns} & \\textbf{Score} & \\textbf{Risk} \\\\\\midrule\\endhead\n';
  tex += '\\bottomrule\\endfoot\n';
  tex += '\\bottomrule\\endlastfoot\n';

  const rows = results.map((r, idx) => ({
    idx: idx + 1,
    url: r.url,
    category: r.category || '',
    patterns: r.error ? 0 : (r.detections?.length ?? 0),
    score: r.error ? '-' : (r.summary?.score ?? '-'),
    risk: r.error ? 'error' : (r.summary?.riskLevel ?? '-'),
  }));

  for (const row of rows) {
    tex += `${row.idx} & ${esc(row.url)} & ${esc(row.category)} & ${row.patterns} & ${row.score} & ${esc(row.risk)} \\\\\n`;
  }

  tex += '\\end{longtable}\n';
  return tex;
}

// Run analysis
main().catch(error => {
  console.error('\n❌ Fatal error:', error);
  process.exit(1);
});

