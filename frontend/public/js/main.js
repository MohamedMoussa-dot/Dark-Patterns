// Dark Pattern Detector - Main JavaScript

document.addEventListener('DOMContentLoaded', () => {
  // Sidebar Toggle for Mobile
  const sidebarToggle = document.getElementById('sidebarToggle');
  const sidebar = document.getElementById('sidebar');
  const sidebarOverlay = document.getElementById('sidebarOverlay');

  if (sidebarToggle && sidebar && sidebarOverlay) {
    sidebarToggle.addEventListener('click', () => {
      sidebar.classList.toggle('active');
      sidebarOverlay.classList.toggle('active');
    });

    sidebarOverlay.addEventListener('click', () => {
      sidebar.classList.remove('active');
      sidebarOverlay.classList.remove('active');
    });
  }

  // Tab Switching
  const tabButtons = document.querySelectorAll('.tab-button');
  const tabContents = document.querySelectorAll('.tab-content');

  tabButtons.forEach(button => {
    button.addEventListener('click', () => {
      const tabName = button.dataset.tab;
      
      tabButtons.forEach(btn => btn.classList.remove('active'));
      tabContents.forEach(content => content.classList.remove('active'));
      
      button.classList.add('active');
      document.getElementById(`${tabName}Tab`).classList.add('active');
    });
  });

  // URL Counter for Bulk Analysis
  const bulkUrlInput = document.getElementById('bulkUrlInput');
  const urlCount = document.getElementById('urlCount');

  if (bulkUrlInput && urlCount) {
    bulkUrlInput.addEventListener('input', () => {
      const urls = bulkUrlInput.value.split('\n').filter(url => url.trim());
      urlCount.textContent = `${urls.length} URL${urls.length !== 1 ? 's' : ''}`;
    });
  }

  // Bulk Analysis Form
  const bulkAnalyzeForm = document.getElementById('bulkAnalyzeForm');
  if (bulkAnalyzeForm) {
    bulkAnalyzeForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      
      const urls = bulkUrlInput.value.split('\n')
        .map(url => url.trim())
        .filter(url => url && url.startsWith('http'));
      
      if (urls.length === 0) {
        alert('Please enter at least one valid URL');
        return;
      }

      const bulkLoading = document.getElementById('bulkLoading');
      const bulkResults = document.getElementById('bulkResults');
      const progressFill = document.getElementById('progressFill');
      const bulkProgress = document.getElementById('bulkProgress');
      const bulkAnalyzeBtn = document.getElementById('bulkAnalyzeBtn');

      bulkLoading.style.display = 'block';
      bulkResults.style.display = 'none';
      bulkResults.innerHTML = '';
      bulkAnalyzeBtn.disabled = true;

      let completed = 0;
      const results = [];

      for (const url of urls) {
        try {
          bulkProgress.textContent = `${completed}/${urls.length}`;
          progressFill.style.width = `${(completed / urls.length) * 100}%`;

          const response = await fetch('/api/analyze', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url })
          });

          const data = await response.json();
          results.push({ url, success: data.success, data });
        } catch (error) {
          results.push({ url, success: false, error: error.message });
        }

        completed++;
        bulkProgress.textContent = `${completed}/${urls.length}`;
        progressFill.style.width = `${(completed / urls.length) * 100}%`;
      }

      // Show results
      bulkLoading.style.display = 'none';
      bulkResults.style.display = 'block';
      bulkAnalyzeBtn.disabled = false;

      results.forEach(result => {
        const itemDiv = document.createElement('div');
        itemDiv.className = `bulk-result-item ${result.success ? 'success' : 'error'}`;
        
        if (result.success) {
          const { summary } = result.data.result;
          itemDiv.innerHTML = `
            <div class="bulk-result-url">${result.url}</div>
            <div class="bulk-result-info">
              <span class="risk-badge risk-${summary.riskLevel}">${summary.riskLevel}</span>
              <span>Score: ${summary.score}/100</span>
              <span>Patterns: ${summary.totalPatterns}</span>
              <a href="/report/${result.data.saved.database.websiteId}" class="btn btn-small">View Report</a>
            </div>
          `;
        } else {
          itemDiv.innerHTML = `
            <div class="bulk-result-url">${result.url}</div>
            <div class="bulk-result-info">
              <span style="color: var(--danger);">❌ Failed: ${result.error || result.data?.message || 'Unknown error'}</span>
            </div>
          `;
        }
        
        bulkResults.appendChild(itemDiv);
      });

      // Reload page after 3 seconds to update stats
      setTimeout(() => window.location.reload(), 3000);
    });
  }

  // Single URL Analyzer Form
  const analyzeForm = document.getElementById('analyzeForm');
  const urlInput = document.getElementById('urlInput');
  const analyzeBtn = document.getElementById('analyzeBtn');
  const loading = document.getElementById('loading');
  const result = document.getElementById('result');

  if (analyzeForm) {
    analyzeForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      
      const url = urlInput.value.trim();
      if (!url) return;

      // Validate URL
      try {
        new URL(url);
      } catch {
        showError('Please enter a valid URL (include http:// or https://)');
        return;
      }

      // Show loading state
      loading.style.display = 'block';
      result.style.display = 'none';
      analyzeBtn.disabled = true;
      analyzeBtn.textContent = 'Analyzing...';

      try {
        const response = await fetch('/api/analyze', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ url }),
        });

        const data = await response.json();

        if (data.success) {
          showSuccess(data.result);
          // Reload page after 2 seconds to update statistics
          setTimeout(() => {
            window.location.href = `/report/${data.saved.database.websiteId}`;
          }, 1500);
        } else {
          showError(data.message || 'Analysis failed');
        }
      } catch (error) {
        console.error('Error:', error);
        showError('Failed to analyze website. Please try again.');
      } finally {
        loading.style.display = 'none';
        analyzeBtn.disabled = false;
        analyzeBtn.textContent = 'Analyze';
      }
    });
  }

  function showSuccess(data) {
    const { summary } = data;
    
    result.className = 'result success';
    result.innerHTML = `
      <h3>✓ Analysis Complete!</h3>
      <div style="margin: 1rem 0;">
        <strong>Risk Level:</strong> 
        <span class="risk-badge risk-${summary.riskLevel}">${summary.riskLevel.toUpperCase()}</span>
      </div>
      <div style="margin: 1rem 0;">
        <strong>Score:</strong> ${summary.score}/100
      </div>
      <div style="margin: 1rem 0;">
        <strong>Patterns Found:</strong> ${summary.totalPatterns}
      </div>
      <p style="margin-top: 1rem; color: var(--text-secondary);">
        Redirecting to full report...
      </p>
    `;
    result.style.display = 'block';
  }

  function showError(message) {
    result.className = 'result error';
    result.innerHTML = `
      <h3>❌ Error</h3>
      <p>${message}</p>
      <p style="margin-top: 1rem; color: var(--text-secondary); font-size: 0.9rem;">
        Common issues:
        <ul style="margin-top: 0.5rem;">
          <li>Website may be blocking automated access</li>
          <li>URL may be unreachable or invalid</li>
          <li>Website may require authentication</li>
        </ul>
      </p>
    `;
    result.style.display = 'block';
  }
});

// Animate bar charts when they come into view
const observerOptions = {
  threshold: 0.5,
  rootMargin: '0px 0px -100px 0px'
};

const observer = new IntersectionObserver((entries) => {
  entries.forEach(entry => {
    if (entry.isIntersecting) {
      entry.target.classList.add('animate');
    }
  });
}, observerOptions);

document.querySelectorAll('.bar-fill, .score-fill').forEach(el => {
  observer.observe(el);
});

