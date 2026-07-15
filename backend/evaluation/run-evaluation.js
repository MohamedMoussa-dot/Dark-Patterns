#!/usr/bin/env node

/**
 * CLI tool to run detector evaluation for thesis validation
 */

import { runEvaluation } from './evaluator.js';

console.log('Starting Dark Pattern Detector Evaluation...\n');
console.log('This will test the detector against ground truth data');
console.log('and generate precision, recall, and F1-score metrics.\n');

runEvaluation()
  .then(() => {
    console.log('✅ Evaluation completed successfully!');
    process.exit(0);
  })
  .catch(error => {
    console.error('❌ Evaluation failed:', error.message);
    console.error(error.stack);
    process.exit(1);
  });

