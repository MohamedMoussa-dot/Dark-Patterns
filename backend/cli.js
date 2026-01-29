#!/usr/bin/env node

/**
 * CLI tool for analyzing websites from the command line
 */

import { analyzeWebsite, batchAnalyze } from './services/detector.js';
import { saveToDatabase, generateJSONReport } from './services/reportGenerator.js';
import { readFileSync, mkdirSync, existsSync } from 'fs';
import { join } from 'path';

const args = process.argv.slice(2);

// Help text
function showHelp() {
  console.log(`
Dark Pattern Detector CLI

Usage:
  node backend/cli.js [options] <url>
  node backend/cli.js --batch <file>

Options:
  --help, -h          Show this help message
  --batch, -b <file>  Analyze multiple URLs from a file (one URL per line)
  --no-save           Don't save results to database
  --output, -o <dir>  Output directory for JSON reports (default: data/results)

Examples:
  node backend/cli.js https://example.com
  node backend/cli.js --batch data/sites.json
  node backend/cli.js --output ./reports https://example.com
`);
}

// Parse arguments
const options = {
  batch: false,
  save: true,
  outputDir: join(process.cwd(), 'data', 'results'),
  url: null,
  batchFile: null,
};

for (let i = 0; i < args.length; i++) {
  const arg = args[i];

  if (arg === '--help' || arg === '-h') {
    showHelp();
    process.exit(0);
  } else if (arg === '--batch' || arg === '-b') {
    options.batch = true;
    options.batchFile = args[++i];
  } else if (arg === '--no-save') {
    options.save = false;
  } else if (arg === '--output' || arg === '-o') {
    options.outputDir = args[++i];
  } else if (!arg.startsWith('-')) {
    options.url = arg;
  }
}

// Ensure output directory exists
if (!existsSync(options.outputDir)) {
  mkdirSync(options.outputDir, { recursive: true });
}

// Main execution
async function main() {
  try {
    if (options.batch) {
      // Batch analysis
      if (!options.batchFile) {
        console.error('Error: Batch file not specified');
        process.exit(1);
      }

      const fileContent = readFileSync(options.batchFile, 'utf-8');
      let urls;

      // Try to parse as JSON first
      try {
        const data = JSON.parse(fileContent);
        urls = Array.isArray(data) ? data : data.urls || [];
      } catch {
        // If not JSON, treat as line-separated URLs
        urls = fileContent.split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#'));
      }

      if (urls.length === 0) {
        console.error('Error: No URLs found in batch file');
        process.exit(1);
      }

      console.log(`\nAnalyzing ${urls.length} websites...`);
      const results = await batchAnalyze(urls);

      // Save results
      results.forEach((result, index) => {
        if (!result.error) {
          if (options.save) {
            saveToDatabase(result);
          }

          const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
          const filename = `batch_${index + 1}_${timestamp}.json`;
          const filepath = join(options.outputDir, filename);
          generateJSONReport(result, filepath);
        }
      });

      console.log(`\n✓ Batch analysis complete!`);
      console.log(`  Successful: ${results.filter(r => !r.error).length}`);
      console.log(`  Failed: ${results.filter(r => r.error).length}`);

    } else {
      // Single URL analysis
      if (!options.url) {
        console.error('Error: URL not specified');
        showHelp();
        process.exit(1);
      }

      const result = await analyzeWebsite(options.url);

      // Save results
      if (options.save) {
        saveToDatabase(result);
      }

      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const hostname = new URL(options.url).hostname;
      const filename = `${hostname}_${timestamp}.json`;
      const filepath = join(options.outputDir, filename);
      generateJSONReport(result, filepath);

      // Print summary
      console.log(`\n╔════════════════════════════════════════╗`);
      console.log(`║  Analysis Complete                     ║`);
      console.log(`╚════════════════════════════════════════╝`);
      console.log(`\nURL: ${result.url}`);
      console.log(`Patterns Found: ${result.summary.totalPatterns}`);
      console.log(`Risk Level: ${result.summary.riskLevel.toUpperCase()}`);
      console.log(`Score: ${result.summary.score}/100`);
      
      if (result.detections.length > 0) {
        console.log(`\nDetected Patterns:`);
        result.detections.forEach((d, i) => {
          console.log(`  ${i + 1}. ${d.type} (${d.severity} severity)`);
          console.log(`     ${d.description}`);
        });
      }

      console.log(`\nReport saved to: ${filepath}`);
    }

  } catch (error) {
    console.error('\n❌ Error:', error.message);
    process.exit(1);
  }
}

main();

