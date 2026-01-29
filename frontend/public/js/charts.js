// Chart.js configurations and initialization

// Initialize Pattern Distribution Chart
function initPatternChart(data) {
  const ctx = document.getElementById('patternChart');
  if (!ctx) return;

  const labels = data.map(item => item.pattern);
  const values = data.map(item => item.count);
  const colors = [
    '#5d5dff', '#4444dd', '#00d97e', '#f6c343', '#e63757',
    '#39afd1', '#84cc16', '#ea580c', '#dc2626', '#64748b'
  ];

  new Chart(ctx, {
    type: 'bar',
    data: {
      labels: labels,
      datasets: [{
        label: 'Detections',
        data: values,
        backgroundColor: colors.slice(0, values.length),
        borderRadius: 8,
        borderSkipped: false,
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          display: false
        },
        tooltip: {
          backgroundColor: 'rgba(0, 0, 0, 0.8)',
          padding: 12,
          borderRadius: 8,
          titleFont: {
            size: 14,
            weight: 'bold'
          },
          bodyFont: {
            size: 13
          }
        }
      },
      scales: {
        y: {
          beginAtZero: true,
          ticks: {
            precision: 0
          },
          grid: {
            color: 'rgba(0, 0, 0, 0.05)'
          }
        },
        x: {
          grid: {
            display: false
          }
        }
      }
    }
  });
}

// Initialize Risk Distribution Pie Chart
function initRiskPieChart(reports) {
  const ctx = document.getElementById('riskPieChart');
  if (!ctx) return;

  const riskCounts = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    safe: 0
  };

  reports.forEach(report => {
    if (riskCounts.hasOwnProperty(report.risk_level)) {
      riskCounts[report.risk_level]++;
    }
  });

  new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: ['Critical', 'High', 'Medium', 'Low', 'Safe'],
      datasets: [{
        data: [
          riskCounts.critical,
          riskCounts.high,
          riskCounts.medium,
          riskCounts.low,
          riskCounts.safe
        ],
        backgroundColor: [
          '#dc2626',
          '#ea580c',
          '#f6c343',
          '#84cc16',
          '#00d97e'
        ],
        borderWidth: 2,
        borderColor: '#fff'
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'bottom',
          labels: {
            padding: 15,
            font: {
              size: 12
            }
          }
        },
        tooltip: {
          backgroundColor: 'rgba(0, 0, 0, 0.8)',
          padding: 12,
          borderRadius: 8
        }
      }
    }
  });
}

// Export initialization functions (for tests / Node environment)
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    initPatternChart,
    initRiskPieChart
  };
}

