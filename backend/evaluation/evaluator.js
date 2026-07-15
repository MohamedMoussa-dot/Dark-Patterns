/**
 * Evaluation Framework for Dark Pattern Detector
 * Calculates Precision, Recall, F1-Score for thesis validation
 */

import { analyzeWebsite } from '../services/detector.js';
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * Load ground truth data
 */
function loadGroundTruth() {
  const groundTruthPath = join(__dirname, 'groundTruth.json');
  return JSON.parse(readFileSync(groundTruthPath, 'utf-8'));
}

/**
 * Calculate True Positives, False Positives, False Negatives
 * @param {Array} detected - Detected patterns
 * @param {Array} expected - Expected patterns from ground truth
 * @returns {Object} Metrics
 */
function calculateMetrics(detected, expected) {
  const detectedTypes = new Set(detected.map(d => d.type));
  const expectedTypes = new Set(expected.map(e => e.type));
  
  // True Positives: Patterns that were expected and detected
  const truePositives = [...detectedTypes].filter(type => expectedTypes.has(type));
  
  // False Positives: Patterns detected but not expected
  const falsePositives = [...detectedTypes].filter(type => !expectedTypes.has(type));
  
  // False Negatives: Patterns expected but not detected
  const falseNegatives = [...expectedTypes].filter(type => !detectedTypes.has(type));
  
  const tp = truePositives.length;
  const fp = falsePositives.length;
  const fn = falseNegatives.length;
  
  // Calculate Precision, Recall, F1
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1Score = precision + recall > 0 ? 2 * (precision * recall) / (precision + recall) : 0;
  
  return {
    truePositives: tp,
    falsePositives: fp,
    falseNegatives: fn,
    precision: parseFloat(precision.toFixed(4)),
    recall: parseFloat(recall.toFixed(4)),
    f1Score: parseFloat(f1Score.toFixed(4)),
    truePositiveList: truePositives,
    falsePositiveList: falsePositives,
    falseNegativeList: falseNegatives,
  };
}

/**
 * Calculate confidence metrics
 * @param {Array} detections - All detections with confidence scores
 * @returns {Object} Confidence statistics
 */
function calculateConfidenceMetrics(detections) {
  if (detections.length === 0) {
    return {
      meanConfidence: 0,
      minConfidence: 0,
      maxConfidence: 0,
      stdDeviation: 0,
    };
  }
  
  const confidences = detections.map(d => d.confidence);
  const mean = confidences.reduce((a, b) => a + b, 0) / confidences.length;
  const min = Math.min(...confidences);
  const max = Math.max(...confidences);
  
  // Standard deviation
  const variance = confidences.reduce((sum, c) => sum + Math.pow(c - mean, 2), 0) / confidences.length;
  const stdDev = Math.sqrt(variance);
  
  return {
    meanConfidence: parseFloat(mean.toFixed(4)),
    minConfidence: parseFloat(min.toFixed(4)),
    maxConfidence: parseFloat(max.toFixed(4)),
    stdDeviation: parseFloat(stdDev.toFixed(4)),
  };
}

/**
 * Calculate layer-specific performance
 * @param {Array} detections - All detections
 * @param {Array} expected - Expected patterns
 * @returns {Object} Layer performance metrics
 */
function calculateLayerPerformance(detections, expected) {
  const layers = ['text', 'dom', 'visual'];
  const layerMetrics = {};
  
  layers.forEach(layer => {
    const layerDetected = detections.filter(d => d.detectionLayer === layer);
    const layerExpected = expected.filter(e => e.layer === layer);
    
    const metrics = calculateMetrics(layerDetected, layerExpected);
    layerMetrics[layer] = {
      ...metrics,
      detectedCount: layerDetected.length,
      expectedCount: layerExpected.length,
    };
  });
  
  return layerMetrics;
}

/**
 * Evaluate a single test case
 * @param {Object} testCase - Ground truth test case
 * @returns {Promise<Object>} Evaluation results
 */
export async function evaluateTestCase(testCase) {
  console.log(`\n📊 Evaluating: ${testCase.testId} (${testCase.description})`);
  console.log(`   URL: ${testCase.url}`);
  
  try {
    // Run detection
    const result = await analyzeWebsite(testCase.url);
    
    // Calculate metrics
    const metrics = calculateMetrics(
      result.detections,
      testCase.groundTruth.expectedPatterns
    );
    
    // Calculate confidence metrics
    const confidenceMetrics = calculateConfidenceMetrics(result.detections);
    
    // Calculate layer-specific performance
    const layerMetrics = calculateLayerPerformance(
      result.detections,
      testCase.groundTruth.expectedPatterns
    );
    
    // Check risk level accuracy
    const riskLevelCorrect = result.summary.riskLevel === testCase.groundTruth.expectedRiskLevel;
    
    // Check score accuracy (within expected range)
    const scoreInRange = result.summary.score >= testCase.groundTruth.expectedScoreRange[0] &&
                         result.summary.score <= testCase.groundTruth.expectedScoreRange[1];
    
    // Calculate accuracy and pass/fail with special handling for zero-expected tests
    let accuracy;
    if (testCase.groundTruth.totalPatterns > 0) {
      accuracy = metrics.truePositives / testCase.groundTruth.totalPatterns;
    } else {
      // If no patterns are expected, accuracy is 1 when detector also found none
      accuracy = (metrics.truePositives === 0 && result.detections.length === 0) ? 1 : 0;
    }

    const passed = (testCase.groundTruth.totalPatterns === 0)
      ? (result.detections.length === 0 && riskLevelCorrect)
      : (metrics.f1Score >= 0.8 && riskLevelCorrect);

    const evaluation = {
      testId: testCase.testId,
      url: testCase.url,
      description: testCase.description,
      timestamp: new Date().toISOString(),
      
      // Detection results
      detected: {
        patterns: result.detections.map(d => ({
          type: d.type,
          layer: d.detectionLayer,
          confidence: d.confidence,
          severity: d.severity,
        })),
        totalCount: result.detections.length,
        score: result.summary.score,
        riskLevel: result.summary.riskLevel,
      },
      
      // Expected results
      expected: {
        patterns: testCase.groundTruth.expectedPatterns.map(p => ({
          type: p.type,
          layer: p.layer,
          severity: p.severity,
        })),
        totalCount: testCase.groundTruth.totalPatterns,
        riskLevel: testCase.groundTruth.expectedRiskLevel,
        scoreRange: testCase.groundTruth.expectedScoreRange,
      },
      
      // Performance metrics
      metrics: {
        ...metrics,
        riskLevelCorrect,
        scoreInRange,
        accuracy,
      },
      
      // Confidence metrics
      confidenceMetrics,
      
      // Layer-specific metrics
      layerMetrics,
      
      // Overall assessment
      passed,
    };
    
    // Print summary
    console.log(`   ✓ Detected: ${evaluation.detected.totalCount} patterns`);
    console.log(`   ✓ Expected: ${evaluation.expected.totalCount} patterns`);
    console.log(`   📈 Precision: ${(metrics.precision * 100).toFixed(1)}%`);
    console.log(`   📈 Recall: ${(metrics.recall * 100).toFixed(1)}%`);
    console.log(`   📈 F1-Score: ${(metrics.f1Score * 100).toFixed(1)}%`);
    console.log(`   🎯 Mean Confidence: ${(confidenceMetrics.meanConfidence * 100).toFixed(1)}%`);
    console.log(`   ${evaluation.passed ? '✅ PASSED' : '❌ FAILED'}`);
    
    return evaluation;
    
  } catch (error) {
    console.error(`   ❌ Error: ${error.message}`);
    return {
      testId: testCase.testId,
      url: testCase.url,
      error: error.message,
      passed: false,
    };
  }
}

/**
 * Run full evaluation suite
 * @returns {Promise<Object>} Complete evaluation report
 */
export async function runEvaluation() {
  console.log('\n╔════════════════════════════════════════════════╗');
  console.log('║  Dark Pattern Detector Evaluation Suite       ║');
  console.log('╚════════════════════════════════════════════════╝\n');
  
  const groundTruth = loadGroundTruth();
  const evaluations = [];
  
  // Evaluate each test case
  for (const testCase of groundTruth) {
    const evaluation = await evaluateTestCase(testCase);
    evaluations.push(evaluation);
    
    // Delay between tests
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  
  // Calculate aggregate metrics
  const validEvaluations = evaluations.filter(e => !e.error);
  
  const aggregateMetrics = {
    totalTests: evaluations.length,
    passedTests: validEvaluations.filter(e => e.passed).length,
    failedTests: validEvaluations.filter(e => !e.passed).length,
    errorTests: evaluations.filter(e => e.error).length,
    
    // Average metrics across all tests
    averagePrecision: validEvaluations.reduce((sum, e) => sum + e.metrics.precision, 0) / validEvaluations.length,
    averageRecall: validEvaluations.reduce((sum, e) => sum + e.metrics.recall, 0) / validEvaluations.length,
    averageF1Score: validEvaluations.reduce((sum, e) => sum + e.metrics.f1Score, 0) / validEvaluations.length,
    
    // Average confidence
    averageConfidence: validEvaluations.reduce((sum, e) => sum + e.confidenceMetrics.meanConfidence, 0) / validEvaluations.length,
    
    // Layer performance (aggregated)
    layerPerformance: {
      text: calculateAverageLayerMetrics(validEvaluations, 'text'),
      dom: calculateAverageLayerMetrics(validEvaluations, 'dom'),
      visual: calculateAverageLayerMetrics(validEvaluations, 'visual'),
    },
  };
  
  // Generate report
  const report = {
    evaluationDate: new Date().toISOString(),
    version: '1.0',
    aggregateMetrics,
    testResults: evaluations,
  };
  
  // Save report
  const reportPath = join(__dirname, '../..', 'data', 'results', `evaluation_${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  
  // Print summary
  console.log('\n╔════════════════════════════════════════════════╗');
  console.log('║  Evaluation Complete                           ║');
  console.log('╚════════════════════════════════════════════════╝\n');
  console.log(`📊 Total Tests: ${aggregateMetrics.totalTests}`);
  console.log(`✅ Passed: ${aggregateMetrics.passedTests}`);
  console.log(`❌ Failed: ${aggregateMetrics.failedTests}`);
  console.log(`\n📈 Overall Performance:`);
  console.log(`   Precision: ${(aggregateMetrics.averagePrecision * 100).toFixed(1)}%`);
  console.log(`   Recall: ${(aggregateMetrics.averageRecall * 100).toFixed(1)}%`);
  console.log(`   F1-Score: ${(aggregateMetrics.averageF1Score * 100).toFixed(1)}%`);
  console.log(`   Mean Confidence: ${(aggregateMetrics.averageConfidence * 100).toFixed(1)}%`);
  console.log(`\n📊 Layer Performance:`);
  console.log(`   Text Layer - F1: ${(aggregateMetrics.layerPerformance.text.f1Score * 100).toFixed(1)}%`);
  console.log(`   DOM Layer - F1: ${(aggregateMetrics.layerPerformance.dom.f1Score * 100).toFixed(1)}%`);
  console.log(`   Visual Layer - F1: ${(aggregateMetrics.layerPerformance.visual.f1Score * 100).toFixed(1)}%`);
  console.log(`\n📄 Report saved to: ${reportPath}\n`);
  
  return report;
}

/**
 * Calculate average layer metrics across all tests
 */
function calculateAverageLayerMetrics(evaluations, layer) {
  const layerEvals = evaluations
    .map(e => e.layerMetrics?.[layer])
    .filter(Boolean);
  
  if (layerEvals.length === 0) {
    return { precision: 0, recall: 0, f1Score: 0 };
  }
  
  return {
    precision: layerEvals.reduce((sum, m) => sum + m.precision, 0) / layerEvals.length,
    recall: layerEvals.reduce((sum, m) => sum + m.recall, 0) / layerEvals.length,
    f1Score: layerEvals.reduce((sum, m) => sum + m.f1Score, 0) / layerEvals.length,
  };
}

