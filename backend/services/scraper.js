import puppeteer from 'puppeteer';
import { join, dirname } from 'path';
import { mkdirSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
// Project root is two levels up from backend/services directory
const PROJECT_ROOT = join(__dirname, '..', '..');

// Ensure screenshots directory exists
const screenshotsDir = join(PROJECT_ROOT, 'data', 'screenshots');
if (!existsSync(screenshotsDir)) {
  mkdirSync(screenshotsDir, { recursive: true });
}

const ACCEPT_REGEX = /^(accept|agree|yes|ok|okay|allow|enable|subscribe|continue|proceed|confirm|got it|sure|fine|buy|purchase|start|begin|join|sign up|upgrade|verstanden|akzeptieren|zustimmen|ja|erlauben|kaufen|jetzt)$/i;
const DECLINE_REGEX = /^(decline|reject|no|deny|disable|cancel|close|dismiss|skip|maybe later|not now|nein|ablehnen|später|schließen|nein danke|abbrechen)$/i;
const MORE_OPTIONS_REGEX = /(settings|preferences|manage|options|more info|customi[sz]e|auswahl|einstellungen|mehr erfahren|details)/i;
const CLOSE_REGEX = /(?:^|\b)(close|dismiss|cancel|schlie(?:ss|ß)en)(?:\b|$)/i;

function mergeUniqueByText(items = []) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = (item?.text || item?.snippet || item?.example || '').trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function mergeDomData(datasets = []) {
  const merged = {
    checkboxes: [],
    radioButtons: [],
    requiredFields: [],
    selects: [],
    modals: [],
    totalCheckboxes: 0,
    preselectedCheckboxes: 0,
    totalRadios: 0,
    preselectedRadios: 0,
  };

  datasets.forEach(data => {
    if (!data) return;
    merged.checkboxes.push(...(data.checkboxes || []));
    merged.radioButtons.push(...(data.radioButtons || []));
    merged.requiredFields.push(...(data.requiredFields || []));
    merged.selects.push(...(data.selects || []));
    merged.modals.push(...(data.modals || []));
    merged.totalCheckboxes += data.totalCheckboxes || 0;
    merged.preselectedCheckboxes += data.preselectedCheckboxes || 0;
    merged.totalRadios += data.totalRadios || 0;
    merged.preselectedRadios += data.preselectedRadios || 0;
  });

  return merged;
}

function mergeVisualData(datasets = []) {
  const merged = {
    buttons: [],
    visualDisparities: [],
    hiddenElements: [],
    acceptButtonCount: 0,
    declineButtonCount: 0,
  };

  datasets.forEach(data => {
    if (!data) return;
    merged.buttons.push(...(data.buttons || []));
    merged.visualDisparities.push(...(data.visualDisparities || []));
    merged.hiddenElements.push(...(data.hiddenElements || []));
    merged.acceptButtonCount += data.acceptButtonCount || 0;
    merged.declineButtonCount += data.declineButtonCount || 0;
  });

  return merged;
}

function mergeDialogData(datasets = []) {
  const dialogs = [];
  datasets.forEach(data => {
    if (!data || !data.dialogs) return;
    dialogs.push(...data.dialogs);
  });

  // Keep the largest dialogs first and avoid exact duplicates
  dialogs.sort((a, b) => (b.areaRatio || 0) - (a.areaRatio || 0));
  const seen = new Set();
  const deduped = [];
  for (const dialog of dialogs) {
    const key = `${dialog.text?.slice(0, 80) || ''}-${dialog.areaRatio || 0}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(dialog);
  }
  return deduped.slice(0, 12);
}

function mergeUrgencySignals(datasets = []) {
  const merged = [];
  datasets.forEach(data => {
    if (!data || !data.urgencySignals) return;
    merged.push(...data.urgencySignals);
  });
  return Array.from(new Set(merged)).slice(0, 12);
}

async function extractInteractionData(target) {
  return await target.evaluate(() => {
    const normalize = (value) => (value || '').toString().trim();
    const lower = (value) => normalize(value).toLowerCase();

    const ACCEPT_REGEX = /^(accept|agree|yes|ok|okay|allow|enable|subscribe|continue|proceed|confirm|got it|sure|fine|buy|purchase|start|begin|join|sign up|upgrade|verstanden|akzeptieren|zustimmen|ja|erlauben|kaufen|jetzt)$/i;
    const DECLINE_REGEX = /^(decline|reject|no|deny|disable|cancel|close|dismiss|skip|maybe later|not now|nein|ablehnen|später|schließen|nein danke|abbrechen)$/i;
    const MORE_OPTIONS_REGEX = /(settings|preferences|manage|options|more info|customi[sz]e|auswahl|einstellungen|mehr erfahren|details)/i;
    const CLOSE_REGEX = /(?:^|\b)(close|dismiss|cancel|schlie(?:ss|ß)en)(?:\b|$)/i;

    const getStyles = (element) => {
      const computed = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return {
        display: computed.display,
        visibility: computed.visibility,
        opacity: parseFloat(computed.opacity),
        width: rect.width,
        height: rect.height,
        fontSize: parseFloat(computed.fontSize),
        fontWeight: computed.fontWeight,
        color: computed.color,
        backgroundColor: computed.backgroundColor,
        borderColor: computed.borderColor,
        borderWidth: computed.borderWidth,
        padding: computed.padding,
        position: computed.position,
        top: rect.top,
        left: rect.left,
        zIndex: computed.zIndex,
      };
    };

    const collectAllElementsDeep = () => {
      const elements = [];
      const walk = (root) => {
        const nodes = root.querySelectorAll ? root.querySelectorAll('*') : [];
        nodes.forEach(el => {
          elements.push(el);
          if (el.shadowRoot) walk(el.shadowRoot);
        });
      };
      walk(document);
      return elements;
    };

    const allElements = collectAllElementsDeep();

    const text = document.body?.innerText || '';

    const buttons = allElements.filter(el => {
      const tag = el.tagName?.toLowerCase();
      if (!tag) return false;
      if (tag === 'button') return true;
      if (tag === 'a' && (el.className || '').toString().toLowerCase().includes('btn')) return true;
      if (tag === 'input') {
        const type = (el.getAttribute('type') || '').toLowerCase();
        return type === 'submit' || type === 'button';
      }
      const role = (el.getAttribute('role') || '').toLowerCase();
      return role === 'button';
    });

    const ctas = buttons.map(btn => ({
      text: btn.innerText?.trim() || btn.value || btn.getAttribute('aria-label'),
      type: btn.tagName?.toLowerCase(),
      classes: btn.className,
    })).filter(btn => btn.text);

    const forms = Array.from(document.querySelectorAll('form')).map(form => ({
      action: form.action,
      method: form.method,
      inputs: Array.from(form.querySelectorAll('input, textarea, select')).map(input => ({
        type: input.type,
        name: input.name,
        required: input.required,
        checked: input.checked,
      })),
    }));

    const checkboxes = allElements.filter(el => el.tagName?.toLowerCase() === 'input' && el.type === 'checkbox').map(cb => {
      const label = cb.labels?.[0]?.innerText || cb.parentElement?.innerText || '';
      return {
        checked: cb.checked,
        defaultChecked: cb.defaultChecked,
        name: cb.name,
        id: cb.id,
        label: label.slice(0, 200).trim(),
        value: cb.value,
        required: cb.required,
        disabled: cb.disabled,
      };
    });

    const radioButtons = allElements.filter(el => el.tagName?.toLowerCase() === 'input' && el.type === 'radio').map(rb => {
      const label = rb.labels?.[0]?.innerText || rb.parentElement?.innerText || '';
      return {
        checked: rb.checked,
        defaultChecked: rb.defaultChecked,
        name: rb.name,
        id: rb.id,
        label: label.slice(0, 200).trim(),
        value: rb.value,
        required: rb.required,
      };
    });

    const requiredFields = allElements.filter(el => {
      const tag = el.tagName?.toLowerCase();
      if (!tag) return false;
      return (tag === 'input' || tag === 'textarea' || tag === 'select') && el.required;
    }).map(field => ({
      type: field.type,
      name: field.name,
      id: field.id,
      placeholder: field.placeholder,
      label: field.labels?.[0]?.innerText || field.getAttribute('aria-label') || '',
    }));

    const selects = allElements.filter(el => el.tagName?.toLowerCase() === 'select').map(select => {
      const options = Array.from(select.options).map(opt => ({
        text: opt.text,
        value: opt.value,
        selected: opt.selected,
        defaultSelected: opt.defaultSelected,
      }));
      return {
        name: select.name,
        id: select.id,
        multiple: select.multiple,
        required: select.required,
        options,
        selectedIndex: select.selectedIndex,
      };
    });

    const isCloseLabel = (label) => {
      const t = normalize(label);
      if (!t) return false;
      if (t === '×' || t === '✕' || t === '✖') return true;
      if (t.length === 1 && (t === 'x' || t === 'X')) return true;
      return /(?:^|\b)(close|dismiss|cancel|schlie(?:ss|ß)en)(?:\b|$)/i.test(t);
    };

    const isCloseCandidate = (el) => {
      const aria = el.getAttribute?.('aria-label');
      const title = el.getAttribute?.('title');
      const text = el.innerText || el.textContent || '';
      if (isCloseLabel(aria) || isCloseLabel(title) || isCloseLabel(text)) return true;
      const id = lower(el.id);
      const cls = lower(el.className);
      return id.includes('close') || id.includes('dismiss') || cls.includes('close') || cls.includes('dismiss');
    };

    const modals = Array.from(document.querySelectorAll(
      '[role="dialog"], [aria-modal="true"], .modal, .popup, .overlay, [class*="modal"], [id*="modal"]'
    )).map(modal => {
      const styles = getStyles(modal);
      const isVisible = styles.display !== 'none' && styles.visibility !== 'hidden' && styles.opacity > 0;
      const closeCandidates = modal.querySelectorAll?.('button, [role="button"], a, [tabindex]') || [];
      let hasCloseButton = false;
      for (let i = 0; i < closeCandidates.length; i++) {
        if (isCloseCandidate(closeCandidates[i])) {
          hasCloseButton = true;
          break;
        }
      }
      return {
        visible: isVisible,
        text: modal.innerText?.slice(0, 500).trim(),
        hasCloseButton,
        zIndex: styles.zIndex,
      };
    }).filter(m => m.visible);

    const isDialogCandidate = (el) => {
      const id = lower(el.id);
      const cls = lower(el.className);
      const role = lower(el.getAttribute?.('role'));
      const ariaModal = lower(el.getAttribute?.('aria-modal'));
      const text = lower(el.innerText || el.textContent || '');
      const hasDialogRole = role === 'dialog' || ariaModal === 'true';
      const looksLikeDialog = id.includes('cookie') || id.includes('consent') || id.includes('banner') ||
        cls.includes('cookie') || cls.includes('consent') || cls.includes('banner') || cls.includes('gdpr');
      const textMatch = /cookie|consent|privacy|gdpr|tracking/i.test(text);
      return hasDialogRole || (looksLikeDialog && textMatch);
    };

    const dialogs = [];
    allElements.forEach(el => {
      if (!isDialogCandidate(el)) return;
      const styles = getStyles(el);
      const isVisible = styles.display !== 'none' && styles.visibility !== 'hidden' && styles.opacity > 0;
      if (!isVisible) return;

      const rect = el.getBoundingClientRect();
      const area = rect.width * rect.height;
      const areaRatio = area / (window.innerWidth * window.innerHeight);
      const dialogText = (el.innerText || el.textContent || '').trim().slice(0, 500);

      const dialogButtons = Array.from(el.querySelectorAll('button, [role="button"], input[type="submit"], input[type="button"], a')).map(btn => {
        const label = (btn.innerText || btn.value || btn.getAttribute('aria-label') || '').trim();
        const labelLower = label.toLowerCase();
        return {
          text: label,
          isAccept: ACCEPT_REGEX.test(labelLower),
          isDecline: DECLINE_REGEX.test(labelLower),
          isMoreOptions: MORE_OPTIONS_REGEX.test(labelLower),
          isClose: CLOSE_REGEX.test(labelLower),
          styles: getStyles(btn),
        };
      }).filter(btn => btn.text);

      const hasAccept = dialogButtons.some(b => b.isAccept);
      const hasDecline = dialogButtons.some(b => b.isDecline);
      const hasMoreOptions = dialogButtons.some(b => b.isMoreOptions);
      const hasClose = dialogButtons.some(b => b.isClose);

      dialogs.push({
        text: dialogText,
        areaRatio: Number(areaRatio.toFixed(3)),
        hasAccept,
        hasDecline,
        hasMoreOptions,
        hasClose,
        buttons: dialogButtons.slice(0, 12),
      });
    });

    const urgencySignals = [];
    const urgencyRegex = /(\b\d{1,2}:\d{2}\b)|(\b\d+\s*(sec|secs|seconds?|min|mins|minutes?|hour|hours?|day|days?)\b)|(\bends?\s+in\b)/i;
    allElements.forEach(el => {
      const textContent = (el.innerText || el.textContent || '').trim();
      if (!textContent || textContent.length < 5 || textContent.length > 120) return;
      const idClass = `${el.id || ''} ${(el.className || '').toString()}`.toLowerCase();
      if (urgencyRegex.test(textContent) || /countdown|timer|expiry|expires/.test(idClass)) {
        urgencySignals.push(textContent.slice(0, 120));
      }
    });

    const buttonsForVisual = buttons.map(btn => {
      const label = (btn.innerText || btn.value || btn.getAttribute('aria-label') || '').trim().toLowerCase();
      const styles = getStyles(btn);
      const isAccept = ACCEPT_REGEX.test(label) || /accept|agree|yes|allow|continue|subscribe/i.test(label);
      const isDecline = DECLINE_REGEX.test(label) || /decline|reject|no thanks|cancel|dismiss|skip|later/i.test(label);
      return {
        text: label.slice(0, 100),
        styles,
        isAccept,
        isDecline,
        visible: styles.display !== 'none' && styles.visibility !== 'hidden' && styles.opacity > 0,
        area: styles.width * styles.height,
      };
    }).filter(btn => btn.visible && btn.text);

    const acceptButtons = buttonsForVisual.filter(b => b.isAccept);
    const declineButtons = buttonsForVisual.filter(b => b.isDecline);
    const visualDisparities = [];

    if (acceptButtons.length > 0 && declineButtons.length > 0) {
      acceptButtons.forEach(accept => {
        declineButtons.forEach(decline => {
          const sizeRatio = accept.area / (decline.area || 1);
          const fontSizeRatio = accept.styles.fontSize / (decline.styles.fontSize || 1);

          if (sizeRatio > 1.3 || fontSizeRatio > 1.2) {
            visualDisparities.push({
              type: 'button-size-disparity',
              acceptButton: accept.text,
              declineButton: decline.text,
              sizeRatio: sizeRatio.toFixed(2),
              fontSizeRatio: fontSizeRatio.toFixed(2),
              acceptArea: Math.round(accept.area),
              declineArea: Math.round(decline.area),
            });
          }
        });
      });
    }

    const hiddenKeywordRegex = /decline|reject|no|cancel|opt.?out|unsubscribe|dismiss|skip|close|later|ablehnen|nein|abmelden|später|schließen|no thanks|maybe later/i;
    const hiddenElements = [];
    allElements.forEach(el => {
      const textValue = el.innerText?.trim();
      if (!textValue || textValue.length <= 5 || textValue.length >= 200) return;
      if (!hiddenKeywordRegex.test(textValue)) return;
      const styles = getStyles(el);
      const isHidden =
        styles.opacity < 0.5 ||
        styles.fontSize < 11 ||
        (styles.width < 60 && textValue.length > 15) ||
        (styles.color === styles.backgroundColor);
      if (!isHidden) return;
      hiddenElements.push({
        text: textValue.slice(0, 100),
        opacity: styles.opacity,
        fontSize: styles.fontSize,
        width: styles.width,
        height: styles.height,
      });
    });

    const visualData = {
      buttons: buttonsForVisual,
      visualDisparities,
      hiddenElements,
      acceptButtonCount: acceptButtons.length,
      declineButtonCount: declineButtons.length,
    };

    return {
      text,
      ctas,
      forms,
      domData: {
        checkboxes,
        radioButtons,
        requiredFields,
        selects,
        modals,
        totalCheckboxes: checkboxes.length,
        preselectedCheckboxes: checkboxes.filter(cb => cb.checked || cb.defaultChecked).length,
        totalRadios: radioButtons.length,
        preselectedRadios: radioButtons.filter(rb => rb.checked || rb.defaultChecked).length,
      },
      visualData,
      dialogData: {
        dialogs: dialogs.slice(0, 12),
      },
      urgencySignals,
    };
  });
}

/**
 * Scrape a website and extract relevant content
 * @param {string} url - The URL to scrape
 * @param {object} options - Scraping options
 * @returns {Promise<object>} Scraped data
 */
export async function scrapeWebsite(url, options = {}) {
  const {
    timeout = 60000,  // Increased to 60 seconds
    waitUntil = 'domcontentloaded',  // Less strict than networkidle2
    headless = true,
    retries = 2,  // Retry failed requests
    dismissCookieBanners = false, // Avoid auto-accepting by default
    collectCookieBehavior = true, // Compare cookies after reject/close when possible
  } = options;

  let browser;
  let lastError;
  
  // Retry logic
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      browser = await puppeteer.launch({ 
        headless: headless ? 'new' : false,
        args: [
          '--no-sandbox', 
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-accelerated-2d-canvas',
          '--disable-gpu',
          '--disable-web-security',
          '--disable-features=IsolateOrigins,site-per-process',
          '--lang=en-US,en'
        ]
      });
      
      const page = await browser.newPage();
      
      // Set viewport
      await page.setViewport({ width: 1920, height: 1080 });
      
      // Set user agent to avoid bot detection
      await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
      
      // Block unnecessary resources to speed up loading (keep stylesheets for proper rendering)
      await page.setRequestInterception(true);
      page.on('request', (req) => {
        const resourceType = req.resourceType();
        if (['font', 'media'].includes(resourceType)) {
          req.abort();
        } else {
          req.continue();
        }
      });
      
      console.log(`Navigating to ${url}... (attempt ${attempt}/${retries})`);
      await page.goto(url, { 
        waitUntil, 
        timeout 
      });

      // Wait for dynamic content to load
      await new Promise(resolve => setTimeout(resolve, 2000));

      // Try to dismiss common cookie/popup dialogs (optional)
      if (dismissCookieBanners) {
        try {
          // Try to clear cookie banners or blocking consent modals,
          // but avoid closing generic modals that may contain dark patterns
          const dismissSelectors = [
            'button[id*="accept"]',
            'button[class*="accept"]',
            'button[id*="cookie"]',
            'button[class*="cookie"]',
            'button:has-text("Accept")',
            'button:has-text("OK")',
            'button:has-text("I agree")'
          ];
          
          for (const selector of dismissSelectors) {
            try {
              const button = await page.$(selector);
              if (button) {
                await button.click();
                await new Promise(resolve => setTimeout(resolve, 500));
                break;
              }
            } catch (e) {
              // Ignore if button not found or can't be clicked
            }
          }
        } catch (e) {
          // Ignore popup handling errors
        }
      }

      // Simulate basic user interaction to trigger scroll / exit-intent popups
      try {
        // Scroll down in steps to trigger scroll-based modals
        for (let i = 0; i < 3; i++) {
          await page.evaluate(() => window.scrollBy(0, window.innerHeight / 2));
          await new Promise(resolve => setTimeout(resolve, 800));
        }

        // Small pause for delayed popups
        await new Promise(resolve => setTimeout(resolve, 1500));

        // Simulate exit-intent by moving the mouse towards the top of the viewport
        await page.mouse.move(400, 600);
        await page.mouse.move(400, 0, { steps: 15 });

        // Wait again so any exit-intent modal can render
        await new Promise(resolve => setTimeout(resolve, 2000));
      } catch (e) {
        // If any of this fails, continue with whatever content we have
      }

      // Extract HTML
      const html = await page.content();

      // Extract metadata
      const metadata = await page.evaluate(() => {
        const getMeta = (name) => {
          const element = document.querySelector(`meta[name="${name}"], meta[property="${name}"]`);
          return element ? element.content : null;
        };

        return {
          title: document.title,
          description: getMeta('description') || getMeta('og:description'),
          keywords: getMeta('keywords'),
          url: window.location.href,
        };
      });

      const mainData = await extractInteractionData(page);
      const frameData = [];

      for (const frame of page.frames()) {
        if (frame === page.mainFrame()) continue;
        try {
          const data = await extractInteractionData(frame);
          frameData.push(data);
        } catch (e) {
          // Ignore cross-origin frame errors
        }
      }

      const allData = [mainData, ...frameData];
      const text = allData.map(d => d?.text || '').join('\n').trim();
      const ctas = mergeUniqueByText(allData.flatMap(d => d?.ctas || []));
      const forms = allData.flatMap(d => d?.forms || []);
      const domData = mergeDomData(allData.map(d => d?.domData));
      const visualData = mergeVisualData(allData.map(d => d?.visualData));
      const dialogData = mergeDialogData(allData.map(d => d?.dialogData));
      const urgencySignals = mergeUrgencySignals(allData);

      // Check for cookies/tracking
      const cookies = await page.cookies();
      let cookieBehavior = null;

      if (collectCookieBehavior) {
        const clickByIntent = async (intent) => {
          const buttons = await page.$$('button, [role="button"], input[type="button"], input[type="submit"], a');
          for (const button of buttons) {
            const text = await page.evaluate(el =>
              (el.innerText || el.value || el.getAttribute('aria-label') || '').trim(),
              button
            );
            if (!text) continue;
            const lowerText = text.toLowerCase();
            const isDecline =
              DECLINE_REGEX.test(lowerText) ||
              /decline|reject|no thanks|opt out|opt-out|deny|disallow|ablehnen|nein danke|abbrechen/i.test(lowerText);
            const isClose =
              CLOSE_REGEX.test(lowerText) ||
              /close|dismiss|schlie(?:ss|ß)en|später|later|not now/i.test(lowerText);
            const isMore =
              MORE_OPTIONS_REGEX.test(lowerText) ||
              /settings|preferences|manage|options|customi[sz]e/i.test(lowerText);

            if (intent === 'decline' && isDecline) {
              await button.click({ delay: 20 });
              await new Promise(resolve => setTimeout(resolve, 1500));
              return { clicked: true, text };
            }
            if (intent === 'close' && isClose) {
              await button.click({ delay: 20 });
              await new Promise(resolve => setTimeout(resolve, 1500));
              return { clicked: true, text };
            }
            if (intent === 'more' && isMore) {
              await button.click({ delay: 20 });
              await new Promise(resolve => setTimeout(resolve, 1500));
              return { clicked: true, text };
            }
          }
          return { clicked: false };
        };

        const initialCookieCount = cookies.length;
        let afterDeclineCount = null;
        let afterCloseCount = null;
        let afterMoreCount = null;

        try {
          const declineResult = await clickByIntent('decline');
          if (declineResult.clicked) {
            const postDecline = await page.cookies();
            afterDeclineCount = postDecline.length;
          } else {
            const closeResult = await clickByIntent('close');
            if (closeResult.clicked) {
              const postClose = await page.cookies();
              afterCloseCount = postClose.length;
            }
          }

          if (afterDeclineCount === null && afterCloseCount === null) {
            const moreResult = await clickByIntent('more');
            if (moreResult.clicked) {
              const postMore = await page.cookies();
              afterMoreCount = postMore.length;
            }
          }
        } catch (e) {
          // Ignore interaction errors
        }

        cookieBehavior = {
          initialCount: initialCookieCount,
          afterDeclineCount,
          afterCloseCount,
          afterMoreOptionsCount: afterMoreCount,
        };
      }

      await browser.close();

      console.log(`✓ Successfully scraped ${url}`);

      return {
        url,
        metadata,
        text,
        html,
        ctas,
        forms,
        domData,
        visualData,
        dialogData,
        urgencySignals,
        cookies: cookies.length,
        cookieBehavior,
        timestamp: new Date().toISOString(),
      };

    } catch (error) {
      if (browser) await browser.close();
      lastError = error;
      
      if (attempt < retries) {
        console.log(`⚠️  Attempt ${attempt} failed, retrying... (${error.message})`);
        await new Promise(resolve => setTimeout(resolve, 2000)); // Wait 2s before retry
      } else {
        console.error(`❌ Failed to scrape ${url} after ${retries} attempts:`, error.message);
      }
    }
  }
  
  // If all retries failed
  throw new Error(`Failed to scrape ${url} after ${retries} attempts: ${lastError.message}`);
}

/**
 * Take a screenshot of a website
 * @param {string} url - The URL to screenshot
 * @param {string} outputPath - Where to save the screenshot
 */
export async function takeScreenshot(url, outputPath) {
  const browser = await puppeteer.launch({ headless: 'new' });
  const page = await browser.newPage();
  await page.setViewport({ width: 1920, height: 1080 });
  await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });
  await page.screenshot({ path: outputPath, fullPage: true });
  await browser.close();
  console.log(`Screenshot saved to ${outputPath}`);
}

