import { scrapeWebsite } from './scraper.js';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { readFileSync, mkdirSync, existsSync } from 'fs';
import puppeteer from 'puppeteer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Load patterns
const patternsPath = join(__dirname, '../utils/patterns.json');
const patterns = JSON.parse(readFileSync(patternsPath, 'utf-8'));

// ------------------------------------------------------------
// Performance optimizations (safe): precompute filters/regexes
// ------------------------------------------------------------
const TEXT_PATTERNS = patterns
  .filter(p => p.detectionLayer === 'text' && p.regex)
  .map(p => ({
    ...p,
    // NOTE: global+case-insensitive to preserve existing match() behavior
    _regex: new RegExp(p.regex, 'gi'),
  }));

// CTA-focused confirmshaming checks are applied many times; compile once.
const CTA_CONFIRMSHAMING_REGEXES = [
  /no\s*,?\s*thanks/i,
  /i\s+hate\s+saving/i,
  /i'?ll\s+pay\s+full/i,
  /no\s*,?\s*i\s+don.?t\s+want/i,
  /continue\s+without\s+(saving|discount|protection|security)/i,
  /nah\s*,?\s*i.?m\s+good/i,
  /nein\s*danke/i,
  /ich\s+verzichte\s+auf\s+(den\s+)?rabatt/i,
  /ich\s+möchte\s+kein\s+geld\s+sparen/i,
  /ich\s+will\s+kein\s+geld\s+sparen/i,
  /ich\s+hasse\s+sparen/i,
  /nein\s*,?\s*ich\s+möchte\s+nicht\s+sparen/i,
];

const POSITIVE_CONSENT_REGEX = /^(accept|agree|yes|ok|okay|allow|enable|subscribe|continue|proceed|confirm|got it|sure|fine|buy|purchase|start|begin|join|sign up|upgrade|verstanden|akzeptieren|zustimmen|ja|erlauben|kaufen|jetzt)$/i;
const NEGATIVE_CONSENT_REGEX = /^(decline|reject|no|deny|disable|cancel|close|dismiss|skip|maybe later|not now|nein|ablehnen|später|schließen|nein danke|abbrechen)$/i;

function matchesAny(regexes, text) {
  for (let i = 0; i < regexes.length; i++) {
    if (regexes[i].test(text)) return true;
  }
  return false;
}

function parseColor(color) {
  if (!color) return null;
  const rgbMatch = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (rgbMatch) {
    return {
      r: parseInt(rgbMatch[1], 10),
      g: parseInt(rgbMatch[2], 10),
      b: parseInt(rgbMatch[3], 10),
    };
  }
  return null;
}

function relativeLuminance({ r, g, b }) {
  const srgb = [r, g, b].map(v => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * srgb[0] + 0.7152 * srgb[1] + 0.0722 * srgb[2];
}

function contrastRatio(colorA, colorB) {
  if (!colorA || !colorB) return null;
  const l1 = relativeLuminance(colorA);
  const l2 = relativeLuminance(colorB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function estimateFleschKincaid(text) {
  if (!text) return null;
  const sentences = text.split(/[.!?]+/).filter(Boolean);
  const words = text.split(/\s+/).filter(Boolean);
  if (sentences.length === 0 || words.length === 0) return null;

  const syllables = words.reduce((sum, word) => {
    const w = word.toLowerCase().replace(/[^a-zäöüß]/g, '');
    if (!w) return sum;
    const groups = w.match(/[aeiouyäöü]+/g);
    const count = groups ? groups.length : 1;
    return sum + Math.max(1, count);
  }, 0);

  const wordsPerSentence = words.length / sentences.length;
  const syllablesPerWord = syllables / words.length;
  return 206.835 - 1.015 * wordsPerSentence - 84.6 * syllablesPerWord;
}

// Ensure screenshots directory exists
// Project root is one level up from backend/services directory
const PROJECT_ROOT = join(__dirname, '..', '..');
const screenshotsDir = join(PROJECT_ROOT, 'data', 'screenshots');
if (!existsSync(screenshotsDir)) {
  mkdirSync(screenshotsDir, { recursive: true });
}

/**
 * Take screenshot when dark patterns are detected
 * @param {string} url - The URL to screenshot
 * @returns {Promise<string|null>} Screenshot path or null if failed
 */
async function takeScreenshotOnDetection(url) {
  let browser;
  try {
    browser = await puppeteer.launch({ 
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });
    
    const page = await browser.newPage();
    await page.setViewport({ width: 1920, height: 1080 });
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
    
    await page.goto(url, { 
      waitUntil: 'domcontentloaded', 
      timeout: 30000 
    });
    
    // Brief wait for rendering
    await new Promise(resolve => setTimeout(resolve, 1500));
    
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const hostname = new URL(url).hostname;
    const filename = `${hostname}_${timestamp}.png`;
    const screenshotPath = join(screenshotsDir, filename);
    
    await page.screenshot({
      path: screenshotPath,
      fullPage: false, // Viewport only for speed
      type: 'png'
    });
    
    await browser.close();
    console.log(`  📸 Screenshot saved: ${filename}`);
    return screenshotPath;
  } catch (error) {
    if (browser) await browser.close();
    console.warn(`  ⚠️  Failed to capture screenshot: ${error.message}`);
    return null;
  }
}

/**
 * Calculate aggregate risk score using Impact × Likelihood model
 * 
 * Risk scoring based on established risk assessment frameworks:
 * - Impact: Severity weight (high=15, medium=10, low=5)
 * - Likelihood/Evidence: Confidence score (0-1)
 * - Risk Contribution per finding: Impact × Likelihood
 * 
 * Deduplication per pattern type (highest contribution only) prevents
 * repeated detections from inflating the score artificially.
 * 
 * Approach follows NIST SP 800-30 Rev.1 and OWASP Risk Rating Methodology:
 * Risk = Impact (severity) × Likelihood (confidence/evidence strength)
 * 
 * @param {Array} detections - Array of detected patterns
 * @returns {number} Aggregate risk score (0-100)
 * 
 * @reference NIST SP 800-30 Rev.1: Guide for Conducting Risk Assessments
 * @reference OWASP Risk Rating Methodology
 * @reference Gray, C. M., et al. (2018). The dark (patterns) side of UX design
 * @reference Mathur, A., et al. (2019). Dark patterns at scale
 */
function calculateScore(detections) {
  const severityWeights = {
    high: 15,    // Psychological manipulation (Gray et al., 2018; Luguri & Strahilevitz, 2021)
    medium: 10,  // Structural obstruction (Mathur et al., 2019)
    low: 5,      // Minor inconvenience
  };

  // Group detections by pattern type to find max contribution per type (deduplication)
  const maxContributionByType = {};

  detections.forEach(detection => {
    const impact = severityWeights[detection.severity] || 10;
    const likelihood = detection.confidence || 0.8; // Default confidence if missing
    const riskContribution = impact * likelihood;

    const type = detection.type || 'unknown';
    if (!maxContributionByType[type] || riskContribution > maxContributionByType[type]) {
      maxContributionByType[type] = riskContribution;
    }
  });

  // Sum the max contributions per type
  const score = Object.values(maxContributionByType).reduce((sum, val) => sum + val, 0);

  return Math.min(Math.round(score), 100);
}

/**
 * Calculate overall risk level based on risk score
 * 
 * Risk level classification maps the continuous risk score to discrete
 * severity bands for easier interpretation and decision-making.
 * 
 * Thresholds calibrated to maintain compatibility with existing evaluation
 * while improving precision through confidence-weighted scoring.
 * 
 * @param {Array} detections - Array of detected patterns
 * @returns {string} Risk level (critical|high|medium|low|safe)
 * 
 * @reference NIST SP 800-30 Rev.1: Risk determination and classification
 * @reference OWASP Risk Rating Methodology: Likelihood and impact assessment
 */
function calculateRiskLevel(detections) {
  const riskScore = calculateScore(detections);

  // Thresholds derived from empirical evaluation and aligned with NIST/OWASP banding principles
  if (riskScore >= 40) {
    return 'critical';  // Multiple high-impact, high-confidence findings
  } else if (riskScore >= 25) {
    return 'high';      // Strong evidence of manipulation patterns
  } else if (riskScore >= 12) {
    return 'medium';    // Moderate risk signals present
  } else if (riskScore > 0) {
    return 'low';       // Minimal risk indicators
  }
  return 'safe';        // No dark patterns detected
}

/**
 * LAYER 1: Text-based detection (Regex/NLP)
 * Detects: Confirmshaming, Fake Urgency
 * @param {string} text - Text to analyze
 * @param {Array} ctas - Call-to-action buttons
 * @returns {Array} Detected patterns
 */
function detectTextPatterns(text, ctas = []) {
  const detections = [];
  const textLower = text.toLowerCase();

  for (const pattern of TEXT_PATTERNS) {
    // IMPORTANT: reset lastIndex for global regex reuse
    pattern._regex.lastIndex = 0;
    const matches = text.match(pattern._regex);

    if (matches && matches.length > 0) {
      const snippet = matches[0];
      const snippetIndex = textLower.indexOf(snippet.toLowerCase());
      let start = snippetIndex;
      let end = snippetIndex + snippet.length;

      // Expand backwards to previous sentence or line break
      while (start > 0 && !['.', '!', '?', '\n', '\r'].includes(text[start - 1])) {
        start--;
      }

      // Skip trailing punctuation/whitespace at the start
      while (start < snippetIndex && /\s/.test(text[start])) {
        start++;
      }

      // Expand forwards to next sentence or line break
      while (end < text.length && !['.', '!', '?', '\n', '\r'].includes(text[end])) {
        end++;
      }

      const rawContext = text.substring(start, end + 1);
      const context = rawContext.replace(/\s+/g, ' ').trim();

      detections.push({
        type: pattern.name,
        category: pattern.category,
        detectionLayer: 'text',
        snippet: context,
        example: snippet,
        confidence: pattern.name === 'Fake Urgency' ? 0.85 : 0.8,
        severity: pattern.severity,
        description: pattern.description,
        matchCount: matches.length,
      });
    }
  }

  // Additional CTA-focused confirmshaming detection (English + German) [[memory:12086714]]
  ctas.forEach(cta => {
    const ctaText = cta.text?.toLowerCase() || '';

    if (matchesAny(CTA_CONFIRMSHAMING_REGEXES, ctaText)) {
      detections.push({
        type: 'Confirmshaming',
        category: 'emotion',
        detectionLayer: 'text',
        snippet: cta.text,
        example: cta.text,
        confidence: 0.9,
        severity: 'high',
        description: 'CTA uses negative or guilt-inducing opt-out text to shame the user for declining.',
        source: 'CTA',
      });
    }
  });

  return detections;
}

/**
 * LAYER 1B: Fake urgency from timer/countdown signals
 * @param {Array<string>} urgencySignals - Extracted urgency text
 * @returns {Array} Detected patterns
 */
function detectUrgencySignals(urgencySignals = []) {
  const detections = [];
  if (!urgencySignals || urgencySignals.length === 0) return detections;

  urgencySignals.forEach(signal => {
    detections.push({
      type: 'Fake Urgency',
      category: 'urgency',
      detectionLayer: 'text',
      snippet: signal,
      example: signal,
      confidence: 0.8,
      severity: 'high',
      description: 'Timer/countdown or time pressure wording detected in the UI.',
      source: 'timer',
    });
  });

  return detections;
}

/**
 * LAYER 2B: Dialog-focused detection (cookie dialog specific)
 * Detects: Forced Action, Misdirection, Confirmshaming, Readability
 * @param {Array} dialogs - Dialog candidates from scraper
 * @returns {Array} Detected patterns
 */
function detectDialogPatterns(dialogs = []) {
  const detections = [];
  if (!dialogs || dialogs.length === 0) return detections;

  dialogs.forEach(dialog => {
    const text = dialog.text || '';
    const buttons = dialog.buttons || [];
    const hasAccept = !!dialog.hasAccept;
    const hasDecline = !!dialog.hasDecline;
    const hasMoreOptions = !!dialog.hasMoreOptions;
    const hasClose = !!dialog.hasClose;
    const areaRatio = dialog.areaRatio || 0;

    // Forced action: accept present, decline missing, no obvious alternative
    if (hasAccept && !hasDecline && !hasMoreOptions) {
      detections.push({
        type: 'Forced Action',
        category: 'obstruction',
        detectionLayer: 'dom',
        snippet: text.slice(0, 160),
        example: 'Cookie dialog shows accept but no decline option.',
        confidence: 0.85,
        severity: 'high',
        description: 'User is forced toward acceptance because no decline option is available on the first layer.',
        details: { areaRatio, hasClose },
      });
    }

    // Forced action: settings layer required to reach decline
    if (hasAccept && !hasDecline && hasMoreOptions) {
      detections.push({
        type: 'Forced Action',
        category: 'obstruction',
        detectionLayer: 'dom',
        snippet: text.slice(0, 160),
        example: 'Reject option hidden behind "more options" layer.',
        confidence: 0.75,
        severity: 'medium',
        description: 'Rejecting requires extra navigation compared to accepting.',
        details: { areaRatio },
      });
    }

    // Forced action: dialog obstructs page without a close button
    if (areaRatio >= 0.6 && !hasClose) {
      detections.push({
        type: 'Forced Action',
        category: 'obstruction',
        detectionLayer: 'visual',
        snippet: text.slice(0, 160),
        example: `Dialog covers ${Math.round(areaRatio * 100)}% of viewport without a close button.`,
        confidence: 0.78,
        severity: 'medium',
        description: 'Large blocking dialog restricts access until interaction.',
        details: { areaRatio },
      });
    }

    // Confirmshaming: guilt-inducing opt-out text
    buttons.forEach(btn => {
      const btnText = btn.text?.toLowerCase() || '';
      if (btn.isDecline && matchesAny(CTA_CONFIRMSHAMING_REGEXES, btnText)) {
        detections.push({
          type: 'Confirmshaming',
          category: 'emotion',
          detectionLayer: 'text',
          snippet: btn.text,
          example: btn.text,
          confidence: 0.9,
          severity: 'high',
          description: 'Opt-out CTA uses guilt-inducing wording.',
          source: 'dialog',
        });
      }
    });

    // Misdirection: label inversion (accept text negative or decline text positive)
    buttons.forEach(btn => {
      const label = btn.text || '';
      const labelLower = label.toLowerCase();
      if (btn.isAccept && NEGATIVE_CONSENT_REGEX.test(labelLower)) {
        detections.push({
          type: 'Misdirection',
          category: 'visual',
          detectionLayer: 'text',
          snippet: label,
          example: 'Accept button labeled like a decline action.',
          confidence: 0.75,
          severity: 'high',
          description: 'Accept/decline meanings appear inverted, confusing user intent.',
        });
      }
      if (btn.isDecline && POSITIVE_CONSENT_REGEX.test(labelLower)) {
        detections.push({
          type: 'Misdirection',
          category: 'visual',
          detectionLayer: 'text',
          snippet: label,
          example: 'Decline button labeled like an accept action.',
          confidence: 0.75,
          severity: 'high',
          description: 'Accept/decline meanings appear inverted, confusing user intent.',
        });
      }
    });

    // Misdirection: accept button visually emphasized by contrast
    const acceptButtons = buttons.filter(b => b.isAccept && b.styles);
    const declineButtons = buttons.filter(b => b.isDecline && b.styles);
    acceptButtons.forEach(acc => {
      declineButtons.forEach(dec => {
        const accBg = parseColor(acc.styles.backgroundColor);
        const decBg = parseColor(dec.styles.backgroundColor);
        const ratio = contrastRatio(accBg, decBg);
        if (ratio && ratio >= 1.5) {
          detections.push({
            type: 'Misdirection',
            category: 'visual',
            detectionLayer: 'visual',
            snippet: `${acc.text} vs ${dec.text}`,
            example: `Background contrast ratio ${ratio.toFixed(2)}`,
            confidence: 0.78,
            severity: 'medium',
            description: 'Accept button has stronger visual emphasis than decline option.',
            details: { contrastRatio: Number(ratio.toFixed(2)) },
          });
        }
      });
    });

    // Misdirection: low readability of dialog text
    const fkScore = estimateFleschKincaid(text);
    if (fkScore !== null && fkScore <= 50) {
      detections.push({
        type: 'Misdirection',
        category: 'visual',
        detectionLayer: 'text',
        snippet: text.slice(0, 160),
        example: `Flesch-Kincaid score ${fkScore.toFixed(1)}`,
        confidence: 0.7,
        severity: 'medium',
        description: 'Dialog text appears difficult to read, reducing informed consent.',
        details: { fkScore: Number(fkScore.toFixed(1)) },
      });
    }
  });

  return detections;
}

/**
 * LAYER 2: DOM-based detection
 * Detects: Preselection, Forced Action
 * @param {object} domData - DOM structure data
 * @param {Array} forms - Form data
 * @returns {Array} Detected patterns
 */
function detectDOMPatterns(domData, forms = []) {
  const detections = [];

  if (!domData) return detections;

  // Detect Preselection patterns
  const preselectedKeywords = ['newsletter', 'subscribe', 'marketing', 'consent', 'insurance', 'warranty', 'protection', 'terms', 'agreement'];

  // Check preselected checkboxes
  if (domData.checkboxes && domData.checkboxes.length > 0) {
    const suspiciousPreselected = domData.checkboxes.filter(cb => {
      if (!cb.checked && !cb.defaultChecked) return false;
      
      const labelLower = (cb.label || cb.name || cb.id || '').toLowerCase();
      return preselectedKeywords.some(keyword => labelLower.includes(keyword));
    });

    if (suspiciousPreselected.length > 0) {
      suspiciousPreselected.forEach(cb => {
        const checkedSource = cb.checked ? 'checked' : 'defaultChecked';
        detections.push({
          type: 'Preselection',
          category: 'obstruction',
          detectionLayer: 'dom',
          snippet: cb.label || cb.name || 'Preselected checkbox',
          example: `Checkbox "${cb.label || cb.name || cb.id || 'unknown'}" is pre-checked`,
          confidence: 0.85,
          severity: 'medium',
          description: 'Checkbox for optional service/subscription is pre-checked, potentially tricking users into unwanted sign-ups',
          details: {
            elementType: 'checkbox',
            name: cb.name,
            id: cb.id,
            label: cb.label,
            checked: !!cb.checked,
            defaultChecked: !!cb.defaultChecked,
            checkedSource,
          },
        });
      });
    }
  }

  // Check preselected radio buttons (only suspicious if it's not required selection)
  if (domData.radioButtons && domData.radioButtons.length > 0) {
    const groupedRadios = {};
    domData.radioButtons.forEach(rb => {
      if (!groupedRadios[rb.name]) groupedRadios[rb.name] = [];
      groupedRadios[rb.name].push(rb);
    });

    Object.keys(groupedRadios).forEach(name => {
      const group = groupedRadios[name];
      const preselected = group.filter(rb => rb.checked || rb.defaultChecked);
      
      if (preselected.length > 0) {
        const labelLower = (preselected[0].label || name || '').toLowerCase();
        const isSuspicious = preselectedKeywords.some(keyword => labelLower.includes(keyword));
        
        if (isSuspicious) {
          const checkedSource = preselected[0].checked ? 'checked' : 'defaultChecked';
          detections.push({
            type: 'Preselection',
            category: 'obstruction',
            detectionLayer: 'dom',
            snippet: preselected[0].label || name,
            example: `Radio button "${preselected[0].label}" is pre-selected`,
            confidence: 0.75,
            severity: 'medium',
            description: 'Radio button for optional service is pre-selected',
            details: {
              elementType: 'radio',
              name,
              label: preselected[0].label,
              checked: !!preselected[0].checked,
              defaultChecked: !!preselected[0].defaultChecked,
              checkedSource,
            },
          });
        }
      }
    });
  }

  // Check preselected dropdown options
  if (domData.selects && domData.selects.length > 0) {
    domData.selects.forEach(select => {
      const selectedOptions = select.options.filter(opt => opt.selected || opt.defaultSelected);
      
      if (selectedOptions.length > 0 && select.selectedIndex > 0) {
        const textLower = (selectedOptions[0].text || select.name || '').toLowerCase();
        const isSuspicious = preselectedKeywords.some(keyword => textLower.includes(keyword));
        
        if (isSuspicious) {
          const checkedSource = selectedOptions[0].selected ? 'selected' : 'defaultSelected';
          detections.push({
            type: 'Preselection',
            category: 'obstruction',
            detectionLayer: 'dom',
            snippet: selectedOptions[0].text,
            example: `Dropdown has "${selectedOptions[0].text}" pre-selected`,
            confidence: 0.75,
            severity: 'medium',
            description: 'Dropdown menu has an option pre-selected that may not be in user\'s best interest',
            details: {
              elementType: 'select',
              name: select.name,
              selectedValue: selectedOptions[0].value,
              selectedText: selectedOptions[0].text,
              selected: !!selectedOptions[0].selected,
              defaultSelected: !!selectedOptions[0].defaultSelected,
              checkedSource,
            },
          });
        }
      }
    });
  }

  // Detect Forced Action patterns
  const forcedActionKeywords = ['email', 'phone', 'account', 'registration', 'signup', 'login', 'password'];

  // Check for excessive required fields
  if (domData.requiredFields && domData.requiredFields.length > 0) {
    const suspiciousRequired = domData.requiredFields.filter(field => {
      const fieldText = (field.name || field.placeholder || field.label || '').toLowerCase();
      return forcedActionKeywords.some(keyword => fieldText.includes(keyword));
    });

    if (suspiciousRequired.length >= 2) {
      detections.push({
        type: 'Forced Action',
        category: 'obstruction',
        detectionLayer: 'dom',
        snippet: `${suspiciousRequired.length} required account/personal fields detected`,
        example: suspiciousRequired.map(f => f.name || f.label).join(', '),
        confidence: 0.75,
        severity: 'medium',
        description: 'Multiple account-related or personal information fields are required, potentially forcing unnecessary registration',
        details: {
          requiredFieldsCount: suspiciousRequired.length,
          fields: suspiciousRequired.map(f => ({
            type: f.type,
            name: f.name,
            label: f.label,
          })),
        },
      });
    }
  }

  // Detect blocking modals without easy dismissal
  if (domData.modals && domData.modals.length > 0) {
    const blockingModals = domData.modals.filter(modal => {
      return modal.visible && !modal.hasCloseButton && modal.text && modal.text.length > 20;
    });

    blockingModals.forEach(modal => {
      detections.push({
        type: 'Forced Action',
        category: 'obstruction',
        detectionLayer: 'dom',
        snippet: modal.text.slice(0, 150),
        example: 'Modal without close button',
        confidence: 0.8,
        severity: 'medium',
        description: 'Blocking modal or popup appears without an easy way to dismiss it, forcing user interaction',
        details: {
          hasCloseButton: modal.hasCloseButton,
          modalText: modal.text.slice(0, 200),
        },
      });
    });
  }

  return detections;
}

/**
 * LAYER 3: Visual-based detection (ENHANCED)
 * Detects: Misdirection (visual manipulation)
 * @param {object} visualData - Visual analysis data
 * @returns {Array} Detected patterns
 */
function detectVisualPatterns(visualData) {
  const detections = [];

  if (!visualData) return detections;

  // ENHANCEMENT 1: More sensitive button size/prominence disparities
  if (visualData.visualDisparities && visualData.visualDisparities.length > 0) {
    visualData.visualDisparities.forEach(disparity => {
      if (disparity.type === 'button-size-disparity') {
        const sizeRatio = parseFloat(disparity.sizeRatio);
        const fontRatio = parseFloat(disparity.fontSizeRatio);
        
        // ENHANCED: Lower thresholds for better detection
        let confidence = 0.65; // Start lower
        if (sizeRatio > 1.8 || fontRatio > 1.3) confidence = 0.75; // Detect moderate disparities
        if (sizeRatio > 2.5 || fontRatio > 1.5) confidence = 0.85; // Strong disparities
        if (sizeRatio > 4.0 || fontRatio > 2.0) confidence = 0.92; // Extreme disparities

        detections.push({
          type: 'Misdirection',
          category: 'visual',
          detectionLayer: 'visual',
          snippet: `Accept button "${disparity.acceptButton}" is ${sizeRatio}x larger than decline button "${disparity.declineButton}"`,
          example: `Size ratio: ${sizeRatio}x, Font ratio: ${fontRatio}x`,
          confidence,
          severity: sizeRatio > 3.0 ? 'high' : 'medium',
          description: 'Accept/agree button is significantly more prominent than decline/reject option, manipulating user attention through visual hierarchy',
          details: {
            acceptButton: disparity.acceptButton,
            declineButton: disparity.declineButton,
            sizeRatio: disparity.sizeRatio,
            fontSizeRatio: disparity.fontSizeRatio,
            acceptArea: disparity.acceptArea,
            declineArea: disparity.declineArea,
          },
        });
      }
    });
  }

  // ENHANCEMENT 2: More aggressive hidden element detection
  if (visualData.hiddenElements && visualData.hiddenElements.length > 0) {
    visualData.hiddenElements.forEach(element => {
      // ENHANCED: Better confidence scoring for hidden elements
      let confidence = 0.70;
      if (element.opacity < 0.5) confidence = 0.78;
      if (element.opacity < 0.4) confidence = 0.85;
      if (element.opacity < 0.3) confidence = 0.90;
      if (element.fontSize < 10) confidence = Math.max(confidence, 0.82);
      if (element.fontSize < 8) confidence = 0.92;

      detections.push({
        type: 'Misdirection',
        category: 'visual',
        detectionLayer: 'visual',
        snippet: element.text,
        example: `Hidden/tiny element: opacity ${element.opacity}, font-size ${element.fontSize}px`,
        confidence,
        severity: 'high',
        description: 'Decline or opt-out option is hidden or made barely visible through low opacity, tiny font size, or color matching',
        details: {
          opacity: element.opacity,
          fontSize: element.fontSize,
          width: element.width,
          height: element.height,
        },
      });
    });
  }

  // ENHANCEMENT 3: Detect ANY imbalance in accept/decline buttons
  if (visualData.acceptButtonCount > 0 && visualData.declineButtonCount === 0) {
    detections.push({
      type: 'Misdirection',
      category: 'visual',
      detectionLayer: 'visual',
      snippet: `${visualData.acceptButtonCount} accept button(s) but no decline option`,
      example: 'Missing decline option',
      confidence: 0.75, // Increased from 0.7
      severity: 'high', // Increased from medium
      description: 'Page presents accept/agree options but no clear decline or reject option, misleading users about their choices',
      details: {
        acceptButtonCount: visualData.acceptButtonCount,
        declineButtonCount: visualData.declineButtonCount,
      },
    });
  }

  // ENHANCEMENT 4: Detect when decline buttons are much fewer than accept
  if (visualData.acceptButtonCount > 2 && visualData.declineButtonCount > 0) {
    const buttonRatio = visualData.acceptButtonCount / visualData.declineButtonCount;
    if (buttonRatio >= 3) {
      detections.push({
        type: 'Misdirection',
        category: 'visual',
        detectionLayer: 'visual',
        snippet: `${visualData.acceptButtonCount} accept buttons vs ${visualData.declineButtonCount} decline button(s)`,
        example: `Button count ratio: ${buttonRatio.toFixed(1)}:1`,
        confidence: 0.72,
        severity: 'medium',
        description: 'Significantly more accept options than decline options, creating visual bias toward acceptance',
        details: {
          acceptButtonCount: visualData.acceptButtonCount,
          declineButtonCount: visualData.declineButtonCount,
          ratio: buttonRatio.toFixed(2),
        },
      });
    }
  }

  // ENHANCEMENT 5: Aggregate multiple visual manipulations
  if (detections.length > 1) {
    // If multiple visual tricks are used together, flag as coordinated misdirection
    const hasSize = detections.some(d => d.snippet.includes('larger'));
    const hasHidden = detections.some(d => d.snippet.includes('Hidden'));
    const hasMissing = detections.some(d => d.snippet.includes('no decline'));
    
    if ((hasSize && hasHidden) || (hasSize && hasMissing) || (hasHidden && hasMissing)) {
      // Boost confidence of existing detections by 5% when multiple tactics are combined
      detections.forEach(d => {
        if (d.confidence < 0.95) {
          d.confidence = Math.min(0.95, d.confidence + 0.05);
        }
      });
    }
  }

  return detections;
}

/**
 * Combined hybrid detection (all three layers)
 * @param {string} text - Text content
 * @param {Array} ctas - Call-to-action buttons
 * @param {Array} forms - Form data
 * @param {object} domData - DOM structure data
 * @param {object} visualData - Visual analysis data
 * @returns {Array} All detected patterns
 */
function detectPatterns(text, ctas = [], forms = [], domData = null, visualData = null, dialogData = [], urgencySignals = []) {
  const detections = [];

  // Layer 1: Text-based detection
  const textDetections = detectTextPatterns(text, ctas);
  detections.push(...textDetections);

  // Layer 1B: Urgency signals (countdowns/timers)
  const urgencyDetections = detectUrgencySignals(urgencySignals);
  detections.push(...urgencyDetections);

  // Layer 2: DOM-based detection
  const domDetections = detectDOMPatterns(domData, forms);
  detections.push(...domDetections);

  // Layer 2B: Dialog-focused detection
  const dialogDetections = detectDialogPatterns(dialogData);
  detections.push(...dialogDetections);

  // Layer 3: Visual-based detection
  const visualDetections = detectVisualPatterns(visualData);
  detections.push(...visualDetections);

  return detections;
}

/**
 * Analyze a website for dark patterns
 * @param {string} url - URL to analyze
 * @param {object} options - Analysis options
 * @returns {Promise<object>} Analysis results
 */
export async function analyzeWebsite(url, options = {}) {
  try {
    console.log(`\n=== Analyzing ${url} ===`);
    
    // Scrape the website
    const scrapedData = await scrapeWebsite(url, options);
    
    // Detect patterns using hybrid detection system (3 layers)
    const detections = detectPatterns(
      scrapedData.text,
      scrapedData.ctas,
      scrapedData.forms,
      scrapedData.domData,
      scrapedData.visualData,
      scrapedData.dialogData || [],
      scrapedData.urgencySignals || []
    );

    // Remove duplicates: same type+category+evidence = one detection (keep highest confidence)
    const uniqueDetections = [];
    const seen = new Map();
    const evidenceSlice = (d) => (d.snippet || d.example || '').toString().replace(/\s+/g, ' ').trim().slice(0, 80);

    detections.forEach(detection => {
      const evidence = evidenceSlice(detection);
      const key = `${detection.type}-${detection.category}-${evidence}`;
      const existing = seen.get(key);

      if (!existing || detection.confidence > existing.confidence) {
        if (existing) {
          const index = uniqueDetections.indexOf(existing);
          if (index > -1) uniqueDetections.splice(index, 1);
        }
        seen.set(key, detection);
        uniqueDetections.push(detection);
      }
    });

    // Calculate metrics
    const score = calculateScore(uniqueDetections);
    const riskLevel = calculateRiskLevel(uniqueDetections);

    // Take screenshot ONLY if dark patterns were detected
    let screenshotPath = null;
    if (uniqueDetections.length > 0) {
      console.log(`  🎯 Dark patterns detected! Taking screenshot...`);
      screenshotPath = await takeScreenshotOnDetection(url);
    } else {
      console.log(`  ✓ No dark patterns detected, skipping screenshot`);
    }

    // Group detections by category
    const detectionsByCategory = {};
    uniqueDetections.forEach(detection => {
      if (!detectionsByCategory[detection.category]) {
        detectionsByCategory[detection.category] = [];
      }
      detectionsByCategory[detection.category].push(detection);
    });

    const result = {
      url,
      timestamp: scrapedData.timestamp,
      metadata: scrapedData.metadata,
      detections: uniqueDetections,
      detectionsByCategory,
      screenshot: screenshotPath, // Include screenshot path in results
      summary: {
        totalPatterns: uniqueDetections.length,
        score,
        riskLevel,
        categoryCounts: Object.keys(detectionsByCategory).reduce((acc, cat) => {
          acc[cat] = detectionsByCategory[cat].length;
          return acc;
        }, {}),
      },
      stats: {
        ctasAnalyzed: scrapedData.ctas?.length || 0,
        formsAnalyzed: scrapedData.forms?.length || 0,
        cookiesDetected: scrapedData.cookies || 0,
        detectionLayers: {
          text: uniqueDetections.filter(d => d.detectionLayer === 'text').length,
          dom: uniqueDetections.filter(d => d.detectionLayer === 'dom').length,
          visual: uniqueDetections.filter(d => d.detectionLayer === 'visual').length,
        },
        dialogCandidates: scrapedData.dialogData?.length || 0,
        urgencySignals: scrapedData.urgencySignals?.length || 0,
        domAnalysis: {
          checkboxes: scrapedData.domData?.totalCheckboxes || 0,
          preselectedCheckboxes: scrapedData.domData?.preselectedCheckboxes || 0,
          radioButtons: scrapedData.domData?.totalRadios || 0,
          requiredFields: scrapedData.domData?.requiredFields?.length || 0,
          modals: scrapedData.domData?.modals?.length || 0,
        },
        visualAnalysis: {
          buttonsAnalyzed: scrapedData.visualData?.buttons?.length || 0,
          visualDisparities: scrapedData.visualData?.visualDisparities?.length || 0,
          hiddenElements: scrapedData.visualData?.hiddenElements?.length || 0,
        },
      },
    };

    console.log(`Found ${uniqueDetections.length} dark patterns (Score: ${score}, Risk: ${riskLevel})`);
    
    return result;

  } catch (error) {
    console.error(`Error analyzing ${url}:`, error.message);
    throw error;
  }
}

/**
 * Batch analyze multiple websites
 * @param {Array<string>} urls - URLs to analyze
 * @returns {Promise<Array>} Analysis results
 */
export async function batchAnalyze(urls) {
  const results = [];
  
  for (const url of urls) {
    try {
      const result = await analyzeWebsite(url);
      results.push(result);
      
      // Add delay to avoid rate limiting
      await new Promise(resolve => setTimeout(resolve, 2000));
    } catch (error) {
      results.push({
        url,
        error: error.message,
        timestamp: new Date().toISOString(),
      });
    }
  }

  return results;
}

