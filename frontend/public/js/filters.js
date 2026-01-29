// Filter and Search Functionality

document.addEventListener('DOMContentLoaded', () => {
  const searchInput = document.getElementById('searchInput');
  const riskFilter = document.getElementById('riskFilter');
  const dateFilter = document.getElementById('dateFilter');
  const sortSelect = document.getElementById('sortSelect');
  
  if (!searchInput) return; // Not on dashboard page
  
  const tableBody = document.querySelector('.reports-table tbody');
  if (!tableBody) return;
  
  const rows = Array.from(tableBody.querySelectorAll('tr'));
  
  // Store original data for each row
  rows.forEach(row => {
    row.dataset.url = row.cells[0].textContent.toLowerCase();
    row.dataset.risk = row.cells[1].textContent.trim().toLowerCase();
    row.dataset.score = parseInt(row.cells[2].textContent);
    row.dataset.date = row.cells[4].textContent;
    row.dataset.dateValue = new Date(row.cells[4].textContent).getTime();
  });
  
  // Filter function
  function filterReports() {
    const searchTerm = searchInput.value.toLowerCase();
    const selectedRisk = riskFilter.value;
    const selectedDate = dateFilter.value;
    const now = new Date().getTime();
    
    rows.forEach(row => {
      let show = true;
      
      // Search filter
      if (searchTerm && !row.dataset.url.includes(searchTerm)) {
        show = false;
      }
      
      // Risk filter
      if (selectedRisk && row.dataset.risk !== selectedRisk) {
        show = false;
      }
      
      // Date filter
      if (selectedDate) {
        const rowDate = row.dataset.dateValue;
        const dayMs = 24 * 60 * 60 * 1000;
        
        switch(selectedDate) {
          case '7':
            if (now - rowDate > 7 * dayMs) show = false;
            break;
          case '30':
            if (now - rowDate > 30 * dayMs) show = false;
            break;
          case '90':
            if (now - rowDate > 90 * dayMs) show = false;
            break;
        }
      }
      
      row.style.display = show ? '' : 'none';
    });
    
    updateResultCount();
  }
  
  // Sort function
  function sortReports() {
    const sortBy = sortSelect.value;
    const visibleRows = rows.filter(row => row.style.display !== 'none');
    
    visibleRows.sort((a, b) => {
      switch(sortBy) {
        case 'score-high':
          return b.dataset.score - a.dataset.score;
        case 'score-low':
          return a.dataset.score - b.dataset.score;
        case 'date-new':
          return b.dataset.dateValue - a.dataset.dateValue;
        case 'date-old':
          return a.dataset.dateValue - b.dataset.dateValue;
        case 'risk':
          const riskOrder = { critical: 0, high: 1, medium: 2, low: 3, safe: 4 };
          return (riskOrder[a.dataset.risk] || 5) - (riskOrder[b.dataset.risk] || 5);
        default:
          return 0;
      }
    });
    
    // Reorder rows in DOM
    visibleRows.forEach(row => tableBody.appendChild(row));
  }
  
  // Update result count
  function updateResultCount() {
    const visibleCount = rows.filter(row => row.style.display !== 'none').length;
    const totalCount = rows.length;
    
    let countEl = document.getElementById('resultCount');
    if (!countEl) {
      countEl = document.createElement('div');
      countEl.id = 'resultCount';
      countEl.className = 'result-count';
      document.querySelector('.reports-section h2').appendChild(countEl);
    }
    
    if (visibleCount < totalCount) {
      countEl.textContent = ` (${visibleCount} of ${totalCount})`;
      countEl.style.display = 'inline';
    } else {
      countEl.style.display = 'none';
    }
  }
  
  // Event listeners
  if (searchInput) {
    searchInput.addEventListener('input', filterReports);
  }
  
  if (riskFilter) {
    riskFilter.addEventListener('change', filterReports);
  }
  
  if (dateFilter) {
    dateFilter.addEventListener('change', filterReports);
  }
  
  if (sortSelect) {
    sortSelect.addEventListener('change', () => {
      sortReports();
    });
  }
  
  // Clear filters
  const clearBtn = document.getElementById('clearFilters');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      searchInput.value = '';
      riskFilter.value = '';
      dateFilter.value = '';
      sortSelect.value = 'date-new';
      filterReports();
      sortReports();
    });
  }
});

