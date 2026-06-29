const STORAGE_KEYS = {
  theme: 'suab-theme',
  recent: 'suab-recent',
  lastPanel: 'suab-last-panel'
};

const defaultTheme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
const themeToggle = document.getElementById('themeToggle');
const installBtn = document.getElementById('installBtn');
const recentList = document.getElementById('recentList');
const panels = Array.from(document.querySelectorAll('.panel'));
const navItems = Array.from(document.querySelectorAll('.nav-item'));
const amortizationPanel = document.getElementById('amortizationPanel');
const amortizationBody = document.getElementById('amortizationBody');

let deferredPrompt = null;
let lastSchedule = [];
let lastLoanView = 'loan';

const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

function getInstallMessage() {
  const ua = navigator.userAgent.toLowerCase();
  const isIOS = /iphone|ipad|ipod/.test(ua);
  const isAndroid = /android/.test(ua);

  if (isStandalone()) {
    return 'SUAB is already installed on this device.';
  }
  if (isIOS) {
    return 'To install SUAB on iPhone or iPad: tap Share, then choose Add to Home Screen.';
  }
  if (isAndroid) {
    return 'If the install prompt does not appear, open the browser menu and choose Add to Home screen or Install app.';
  }
  return 'If the install prompt does not appear, use your browser menu or address bar install icon to install SUAB.';
}

async function handleInstallClick() {
  if (isStandalone()) {
    installBtn.textContent = 'Installed';
    alert(getInstallMessage());
    return;
  }

  if (deferredPrompt) {
    deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      installBtn.textContent = 'Installed';
      installBtn.disabled = true;
    }
    deferredPrompt = null;
    return;
  }

  alert(getInstallMessage());
}

const formatCurrency = (value) => {
  const amount = Number(value) || 0;
  return '₹' + amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const formatNumber = (value, decimals = 2) => {
  return Number(value).toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
};

const clampValue = (value) => Number.isFinite(value) ? value : 0;

function getTenure(inputId, unitId) {
  const value = parseFloat(document.getElementById(inputId).value);
  const unit = document.getElementById(unitId).value;
  const years = unit === 'months' ? value / 12 : value;
  const months = Math.round(years * 12);
  return { value, unit, years, months };
}

function formatTenure(tenure) {
  const label = tenure.unit === 'months' ? 'month' : 'year';
  const decimals = Number.isInteger(tenure.value) ? 0 : 2;
  return `${formatNumber(tenure.value, decimals)} ${label}${tenure.value === 1 ? '' : 's'}`;
}

function isValidTenure(tenure) {
  return Number.isFinite(tenure.value) && tenure.value > 0 && tenure.months > 0;
}

function buildMonthlyChartPoints(months, getValue) {
  return Array.from({ length: months + 1 }, (_, i) => ({ x: i, y: getValue(i) }));
}

function setTheme(theme) {
  document.body.dataset.theme = theme;
  localStorage.setItem(STORAGE_KEYS.theme, theme);
  themeToggle.textContent = theme === 'dark' ? 'Light' : 'Dark';
}

function initTheme() {
  const stored = localStorage.getItem(STORAGE_KEYS.theme);
  setTheme(stored || defaultTheme);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (event) => {
    if (!localStorage.getItem(STORAGE_KEYS.theme)) {
      setTheme(event.matches ? 'dark' : 'light');
    }
  });
}

function activatePanel(name) {
  panels.forEach((panel) => panel.classList.toggle('active', panel.dataset.panel === name));
  navItems.forEach((item) => item.classList.toggle('active', item.dataset.panel === name));
  localStorage.setItem(STORAGE_KEYS.lastPanel, name);
}

function loadLastPanel() {
  const savedPanel = localStorage.getItem(STORAGE_KEYS.lastPanel);
  if (savedPanel) {
    activatePanel(savedPanel);
  }
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./service-worker.js').catch((error) => {
      console.warn('Service worker failed', error);
    });
  }
}

function saveRecent(title, summary) {
  const recent = JSON.parse(localStorage.getItem(STORAGE_KEYS.recent) || '[]');
  recent.unshift({ title, summary, time: Date.now() });
  localStorage.setItem(STORAGE_KEYS.recent, JSON.stringify(recent.slice(0, 6)));
  renderRecent();
}

function renderRecent() {
  const recent = JSON.parse(localStorage.getItem(STORAGE_KEYS.recent) || '[]');
  recentList.innerHTML = recent.length
    ? recent.map((item) => `<div class="recent-item"><strong>${item.title}</strong><div>${item.summary}</div></div>`).join('')
    : '<p class="recent-item">No recent calculations yet.</p>';
}

function validateInputs(fields) {
  return fields.every(({ value, name }) => {
    const number = parseFloat(value);
    return !Number.isNaN(number) && number >= 0;
  });
}

function calculateEMI(principal, annualRate, years) {
  const monthlyRate = annualRate / 100 / 12;
  const months = Math.round(years * 12);
  if (months <= 0) return null;
  if (monthlyRate === 0) {
    const emi = principal / months;
    return { emi, totalPayment: principal, totalInterest: 0 };
  }
  const factor = Math.pow(1 + monthlyRate, months);
  const emi = (principal * monthlyRate * factor) / (factor - 1);
  return { emi, totalPayment: emi * months, totalInterest: emi * months - principal };
}

function calculateSimpleInterest(principal, annualRate, years) {
  const interest = principal * annualRate * years / 100;
  return { interest, total: principal + interest };
}

function calculateCompound(principal, annualRate, years, frequency = 12) {
  const rate = annualRate / 100;
  const amount = principal * Math.pow(1 + rate / frequency, frequency * years);
  return { amount, interest: amount - principal };
}

function amortizationSchedule(principal, annualRate, years) {
  const monthlyRate = annualRate / 100 / 12;
  const months = Math.round(years * 12);
  const result = [];
  if (months <= 0) return result;
  const { emi } = calculateEMI(principal, annualRate, years);
  let balance = principal;
  for (let month = 1; month <= months; month += 1) {
    const interest = balance * monthlyRate;
    const principalPaid = emi - interest;
    balance = Math.max(0, balance - principalPaid);
    result.push({ month, emi, principalPaid, interest, balance });
  }
  return result;
}

function getLoanChartData(schedule) {
  return schedule.map((row) => ({ x: row.month, y: row.balance }));
}

function drawLineChart(canvas, points, color = '#4f8aff') {
  const ctx = canvas.getContext('2d');
  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);
  if (!points.length) {
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.font = '18px Inter, sans-serif';
    ctx.fillText('Run a calculation to see a chart', 22, 42);
    return;
  }
  const maxY = Math.max(...points.map((point) => point.y));
  const minY = Math.min(...points.map((point) => point.y));
  const padding = 32;
  const xScale = (width - padding * 2) / Math.max(points.length - 1, 1);
  const yScale = (height - padding * 2) / (maxY - minY || 1);
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.beginPath();
  points.forEach((point, index) => {
    const x = padding + index * xScale;
    const y = height - padding - (point.y - minY) * yScale;
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.fillStyle = 'rgba(79, 138, 255, 0.18)';
  ctx.beginPath();
  points.forEach((point, index) => {
    const x = padding + index * xScale;
    const y = height - padding - (point.y - minY) * yScale;
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.lineTo(width - padding, height - padding);
  ctx.lineTo(padding, height - padding);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 1;
  for (let i = 0; i < points.length; i += Math.ceil(points.length / 6) || 1) {
    const x = padding + i * xScale;
    ctx.beginPath();
    ctx.moveTo(x, padding);
    ctx.lineTo(x, height - padding);
    ctx.stroke();
  }
}

function drawPieChart(canvas, segments) {
  const ctx = canvas.getContext('2d');
  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);
  const total = segments.reduce((sum, item) => sum + item.value, 0);
  if (total === 0) {
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.font = '18px Inter, sans-serif';
    ctx.fillText('Chart will appear after calculation', 22, 42);
    return;
  }
  let startAngle = -Math.PI / 2;
  const radius = Math.min(width, height) / 2 - 36;
  const centerX = width / 2;
  const centerY = height / 2;
  segments.forEach((segment, index) => {
    const sliceAngle = (segment.value / total) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(centerX, centerY);
    ctx.arc(centerX, centerY, radius, startAngle, startAngle + sliceAngle);
    ctx.closePath();
    ctx.fillStyle = segment.color;
    ctx.fill();
    startAngle += sliceAngle;
  });
}

function downloadCSV(rows, filename) {
  const csv = rows.map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function exportPDF() {
  window.print();
}

function updateAmortizationTable(schedule) {
  amortizationBody.innerHTML = schedule
    .map((row) => `
      <tr>
        <td>${row.month}</td>
        <td>${formatCurrency(row.emi)}</td>
        <td>${formatCurrency(row.principalPaid)}</td>
        <td>${formatCurrency(row.interest)}</td>
        <td>${formatCurrency(row.balance)}</td>
      </tr>
    `)
    .join('');
}

function renderLoanResult({ emi, totalPayment, totalInterest, amount, interest }, mode, principal, tenure) {
  const summary = document.getElementById('loanSummary');
  const tenureLabel = formatTenure(tenure);
  if (mode === 'emi') {
    summary.innerHTML = `
      <div class="result-row">
        <div class="result-item"><strong>${formatCurrency(emi)}</strong><span>Monthly EMI</span></div>
        <div class="result-item"><strong>${formatCurrency(totalPayment)}</strong><span>Total payment</span></div>
        <div class="result-item"><strong>${formatCurrency(totalInterest)}</strong><span>Total interest</span></div>
      </div>
      <p>Loan amortization is available below for every EMI payment.</p>
    `;
    return `EMI ₹${formatNumber(emi)} | Total ₹${formatNumber(totalPayment)} | Interest ₹${formatNumber(totalInterest)}`;
  }
  if (mode === 'simple') {
    summary.innerHTML = `
      <div class="result-row">
        <div class="result-item"><strong>${formatCurrency(interest)}</strong><span>Total interest</span></div>
        <div class="result-item"><strong>${formatCurrency(amount)}</strong><span>Total due</span></div>
      </div>
      <p>Simple interest on ₹${formatNumber(principal)} for ${tenureLabel}.</p>
    `;
    return `Simple interest ₹${formatNumber(interest)} | Total ₹${formatNumber(amount)}`;
  }
  summary.innerHTML = `
    <div class="result-row">
      <div class="result-item"><strong>${formatCurrency(interest)}</strong><span>Compound interest</span></div>
      <div class="result-item"><strong>${formatCurrency(amount)}</strong><span>Total amount</span></div>
    </div>
    <p>Compound growth for ₹${formatNumber(principal)} over ${tenureLabel}.</p>
  `;
  return `Compound amount ₹${formatNumber(amount)} | Interest ₹${formatNumber(interest)}`;
}

function runLoanCalculation() {
  const principal = parseFloat(document.getElementById('loanPrincipal').value);
  const annualRate = parseFloat(document.getElementById('loanRate').value);
  const tenure = getTenure('loanYears', 'loanTenureUnit');
  const years = tenure.years;
  const mode = document.querySelector('input[name="loanMode"]:checked').value;

  if (![principal, annualRate].every((value) => Number.isFinite(value) && value >= 0) || !isValidTenure(tenure)) {
    document.getElementById('loanSummary').textContent = 'Please enter positive values for loan amount, rate, and tenure.';
    return;
  }

  let summaryText = '';

  if (mode === 'emi') {
    const result = calculateEMI(principal, annualRate, years);
    lastSchedule = amortizationSchedule(principal, annualRate, years);
    summaryText = renderLoanResult(result, mode, principal, tenure);
    drawLineChart(document.getElementById('loanChart'), getLoanChartData(lastSchedule));
  } else if (mode === 'simple') {
    const { interest, total } = calculateSimpleInterest(principal, annualRate, years);
    renderLoanResult({ amount: total, interest }, mode, principal, tenure);
    const chartData = buildMonthlyChartPoints(tenure.months, (month) => principal + (principal * annualRate * (month / 12)) / 100);
    drawLineChart(document.getElementById('loanChart'), chartData);
    summaryText = `Interest ₹${formatNumber(interest)} | Total ₹${formatNumber(total)}`;
  } else {
    const { amount, interest } = calculateCompound(principal, annualRate, years);
    renderLoanResult({ amount, interest }, mode, principal, tenure);
    const chartData = buildMonthlyChartPoints(tenure.months, (month) => principal * Math.pow(1 + annualRate / 100, month / 12));
    drawLineChart(document.getElementById('loanChart'), chartData);
    summaryText = `Amount ₹${formatNumber(amount)} | Interest ₹${formatNumber(interest)}`;
  }
  saveRecent('Loan calculator', summaryText || 'Loan calculation completed');
}

function runDepositCalculation() {
  const principal = parseFloat(document.getElementById('fdPrincipal').value);
  const annualRate = parseFloat(document.getElementById('fdRate').value);
  const tenure = getTenure('fdYears', 'fdTenureUnit');
  const years = tenure.years;
  const frequency = parseInt(document.getElementById('fdCompound').value, 10);
  const mode = document.querySelector('input[name="fdMode"]:checked').value;

  if (![principal, annualRate].every((value) => Number.isFinite(value) && value >= 0) || !isValidTenure(tenure)) {
    document.getElementById('fdSummary').textContent = 'Enter deposit, rate, and tenure to estimate maturity value.';
    return;
  }

  let result;
  if (mode === 'compound') {
    result = calculateCompound(principal, annualRate, years, frequency);
  } else {
    const { interest, total } = calculateSimpleInterest(principal, annualRate, years);
    result = { amount: total, interest };
  }

  document.getElementById('fdSummary').innerHTML = `
    <div class="result-row">
      <div class="result-item"><strong>${formatCurrency(result.amount)}</strong><span>Maturity amount</span></div>
      <div class="result-item"><strong>${formatCurrency(result.interest)}</strong><span>Interest earned</span></div>
    </div>
    <p>${mode === 'compound' ? 'Compound' : 'Simple'} return for ${formatTenure(tenure)}.</p>
  `;

  const points = buildMonthlyChartPoints(tenure.months, (month) => {
    const pointYears = month / 12;
    return mode === 'compound'
      ? principal * Math.pow(1 + annualRate / 100 / frequency, frequency * pointYears)
      : principal + (principal * annualRate * pointYears) / 100;
  });
  drawLineChart(document.getElementById('fdChart'), points, '#2abf7f');
  saveRecent('Fixed Deposit', `Maturity ₹${formatNumber(result.amount)}, Interest ₹${formatNumber(result.interest)}`);
}

function runRDCalculation() {
  const monthly = parseFloat(document.getElementById('rdMonthly').value);
  const annualRate = parseFloat(document.getElementById('rdRate').value);
  const tenure = getTenure('rdYears', 'rdTenureUnit');

  if (![monthly, annualRate].every((value) => Number.isFinite(value) && value >= 0) || !isValidTenure(tenure)) {
    document.getElementById('rdSummary').textContent = 'Enter monthly deposit, rate, and tenure for RD maturity.';
    return;
  }

  const months = tenure.months;
  const monthlyRate = annualRate / 100 / 12;
  let maturity = 0;
  for (let i = 1; i <= months; i += 1) {
    maturity = (maturity + monthly) * (1 + monthlyRate);
  }
  const totalContribution = monthly * months;
  const interest = maturity - totalContribution;

  document.getElementById('rdSummary').innerHTML = `
    <div class="result-row">
      <div class="result-item"><strong>${formatCurrency(maturity)}</strong><span>Maturity amount</span></div>
      <div class="result-item"><strong>${formatCurrency(totalContribution)}</strong><span>Total contribution</span></div>
      <div class="result-item"><strong>${formatCurrency(interest)}</strong><span>Interest earned</span></div>
    </div>
    <p>Recurring deposit growth over ${formatTenure(tenure)}.</p>
  `;

  const points = Array.from({ length: months + 1 }, (_, i) => ({ x: i, y: i === 0 ? 0 : (Array.from({ length: i }, (_, idx) => 1).reduce((acc, _, idx) => (acc + monthly) * (1 + monthlyRate), 0)) }));
  drawLineChart(document.getElementById('rdChart'), points, '#f3b341');
  saveRecent('Recurring Deposit', `Maturity ₹${formatNumber(maturity)}, Interest ₹${formatNumber(interest)}`);
}

function runSIPCalculation() {
  const monthly = parseFloat(document.getElementById('sipMonthly').value);
  const annualRate = parseFloat(document.getElementById('sipRate').value);
  const tenure = getTenure('sipYears', 'sipTenureUnit');

  if (![monthly, annualRate].every((value) => Number.isFinite(value) && value >= 0) || !isValidTenure(tenure)) {
    document.getElementById('sipSummary').textContent = 'Enter investment, return, and period to estimate SIP growth.';
    return;
  }

  const months = tenure.months;
  const monthlyRate = annualRate / 100 / 12;
  const futureValue = monthlyRate === 0
    ? monthly * months
    : monthly * (Math.pow(1 + monthlyRate, months) - 1) / monthlyRate * (1 + monthlyRate);
  const totalInvested = monthly * months;
  const gain = futureValue - totalInvested;

  document.getElementById('sipSummary').innerHTML = `
    <div class="result-row">
      <div class="result-item"><strong>${formatCurrency(futureValue)}</strong><span>Future value</span></div>
      <div class="result-item"><strong>${formatCurrency(totalInvested)}</strong><span>Total invested</span></div>
      <div class="result-item"><strong>${formatCurrency(gain)}</strong><span>Wealth gained</span></div>
    </div>
    <p>Monthly SIP with ${annualRate}% annual return over ${formatTenure(tenure)}.</p>
  `;

  const points = Array.from({ length: months + 1 }, (_, i) => {
    const value = i === 0 ? 0 : monthlyRate === 0
      ? monthly * i
      : monthly * (Math.pow(1 + monthlyRate, i) - 1) / monthlyRate * (1 + monthlyRate);
    return { x: i, y: value };
  });
  drawLineChart(document.getElementById('sipChart'), points, '#4f8aff');
  saveRecent('SIP', `Future ₹${formatNumber(futureValue)}, Gain ₹${formatNumber(gain)}`);
}

function runLumpSumCalculation() {
  const principal = parseFloat(document.getElementById('lumpAmount').value);
  const annualRate = parseFloat(document.getElementById('lumpRate').value);
  const tenure = getTenure('lumpYears', 'lumpTenureUnit');
  const years = tenure.years;

  if (![principal, annualRate].every((value) => Number.isFinite(value) && value >= 0) || !isValidTenure(tenure)) {
    document.getElementById('lumpSummary').textContent = 'Provide investment, return, and duration to estimate future value.';
    return;
  }

  const futureValue = principal * Math.pow(1 + annualRate / 100, years);
  const gain = futureValue - principal;

  document.getElementById('lumpSummary').innerHTML = `
    <div class="result-row">
      <div class="result-item"><strong>${formatCurrency(futureValue)}</strong><span>Future value</span></div>
      <div class="result-item"><strong>${formatCurrency(principal)}</strong><span>Initial investment</span></div>
      <div class="result-item"><strong>${formatCurrency(gain)}</strong><span>Wealth gained</span></div>
    </div>
    <p>Growth projection for a one-time investment over ${formatTenure(tenure)}.</p>
  `;

  const points = buildMonthlyChartPoints(tenure.months, (month) => principal * Math.pow(1 + annualRate / 100, month / 12));
  drawLineChart(document.getElementById('lumpChart'), points, '#2abf7f');
  saveRecent('Lump Sum', `Future ₹${formatNumber(futureValue)}, Gain ₹${formatNumber(gain)}`);
}

function runCompareCalculation() {
  const principal1 = parseFloat(document.getElementById('comp1Principal').value);
  const rate1 = parseFloat(document.getElementById('comp1Rate').value);
  const tenure1 = getTenure('comp1Years', 'comp1TenureUnit');
  const principal2 = parseFloat(document.getElementById('comp2Principal').value);
  const rate2 = parseFloat(document.getElementById('comp2Rate').value);
  const tenure2 = getTenure('comp2Years', 'comp2TenureUnit');

  if (![principal1, rate1, principal2, rate2].every((value) => Number.isFinite(value) && value >= 0) || !isValidTenure(tenure1) || !isValidTenure(tenure2)) {
    document.getElementById('compareSummary').textContent = 'Complete both loan inputs to compare EMI, interest, and total payment.';
    return;
  }

  const loan1 = calculateEMI(principal1, rate1, tenure1.years);
  const loan2 = calculateEMI(principal2, rate2, tenure2.years);
  const cheaper = loan1.totalPayment <= loan2.totalPayment ? 'Loan 1 is more economical' : 'Loan 2 is more economical';
  const highlight1 = loan1.totalPayment <= loan2.totalPayment ? '✅' : '';
  const highlight2 = loan2.totalPayment < loan1.totalPayment ? '✅' : '';

  document.getElementById('compareSummary').innerHTML = `
    <div class="result-row">
      <div class="result-item"><strong>${formatCurrency(loan1.emi)}</strong><span>Loan 1 EMI</span></div>
      <div class="result-item"><strong>${formatCurrency(loan2.emi)}</strong><span>Loan 2 EMI</span></div>
    </div>
    <div class="result-row">
      <div class="result-item"><strong>${formatCurrency(loan1.totalPayment)}</strong><span>Loan 1 total</span></div>
      <div class="result-item"><strong>${formatCurrency(loan2.totalPayment)}</strong><span>Loan 2 total</span></div>
    </div>
    <div class="result-row">
      <div class="result-item"><strong>${formatCurrency(loan1.totalInterest)}</strong><span>Loan 1 interest</span></div>
      <div class="result-item"><strong>${formatCurrency(loan2.totalInterest)}</strong><span>Loan 2 interest</span></div>
    </div>
    <p>${cheaper}</p>
  `;

  saveRecent('Loan comparison', cheaper);
}

function runInflationCalculation() {
  const present = parseFloat(document.getElementById('inflPresent').value);
  const rate = parseFloat(document.getElementById('inflRate').value);
  const tenure = getTenure('inflYears', 'inflTenureUnit');
  const years = tenure.years;

  if (![present, rate].every((value) => Number.isFinite(value) && value >= 0) || !isValidTenure(tenure)) {
    document.getElementById('inflationSummary').textContent = 'Enter present value, inflation, and years to project future purchasing power.';
    return;
  }

  const futureValue = present * Math.pow(1 + rate / 100, years);
  const purchasingPower = present / Math.pow(1 + rate / 100, years);

  document.getElementById('inflationSummary').innerHTML = `
    <div class="result-row">
      <div class="result-item"><strong>${formatCurrency(futureValue)}</strong><span>Future cost</span></div>
      <div class="result-item"><strong>${formatCurrency(purchasingPower)}</strong><span>Future purchasing power</span></div>
    </div>
    <p>Your money will be worth about ${formatCurrency(purchasingPower)} in today's terms after ${formatTenure(tenure)}.</p>
  `;

  saveRecent('Inflation estimate', `Future ₹${formatNumber(futureValue)} | Purchasing power ₹${formatNumber(purchasingPower)}`);
}

function runGoalCalculation() {
  const target = parseFloat(document.getElementById('goalTarget').value);
  const rate = parseFloat(document.getElementById('goalRate').value);
  const tenure = getTenure('goalYears', 'goalTenureUnit');

  if (![target, rate].every((value) => Number.isFinite(value) && value >= 0) || !isValidTenure(tenure)) {
    document.getElementById('goalSummary').textContent = 'Enter target amount, return rate, and duration to estimate monthly savings.';
    return;
  }

  const months = tenure.months;
  const monthlyRate = rate / 100 / 12;
  const requiredMonthly = monthlyRate === 0
    ? target / months
    : target * monthlyRate / (Math.pow(1 + monthlyRate, months) - 1);

  document.getElementById('goalSummary').innerHTML = `
    <div class="result-row">
      <div class="result-item"><strong>${formatCurrency(requiredMonthly)}</strong><span>Required monthly investment</span></div>
      <div class="result-item"><strong>${formatCurrency(target)}</strong><span>Target amount</span></div>
    </div>
    <p>Save consistently to reach ₹${formatNumber(target)} in ${formatTenure(tenure)}.</p>
  `;

  saveRecent('Savings goal', `Monthly ₹${formatNumber(requiredMonthly)} to reach ₹${formatNumber(target)}`);
}

function wireEvents() {
  themeToggle.addEventListener('click', () => setTheme(document.body.dataset.theme === 'dark' ? 'light' : 'dark'));
  navItems.forEach((item) => item.addEventListener('click', () => activatePanel(item.dataset.panel)));
  document.getElementById('loanCalculate').addEventListener('click', runLoanCalculation);
  document.getElementById('fdCalculate').addEventListener('click', runDepositCalculation);
  document.getElementById('rdCalculate').addEventListener('click', runRDCalculation);
  document.getElementById('sipCalculate').addEventListener('click', runSIPCalculation);
  document.getElementById('lumpCalculate').addEventListener('click', runLumpSumCalculation);
  document.getElementById('compareCalculate').addEventListener('click', runCompareCalculation);
  document.getElementById('inflationCalculate').addEventListener('click', runInflationCalculation);
  document.getElementById('goalCalculate').addEventListener('click', runGoalCalculation);
  document.getElementById('loanScheduleBtn').addEventListener('click', () => {
    amortizationPanel.classList.toggle('hidden');
    if (!amortizationPanel.classList.contains('hidden') && lastSchedule.length) {
      updateAmortizationTable(lastSchedule);
    }
  });
  document.getElementById('downloadLoanCsv').addEventListener('click', () => {
    if (!lastSchedule.length) return;
    const rows = [[ 'Month', 'EMI', 'Principal', 'Interest', 'Balance' ], ...lastSchedule.map((row) => [row.month, formatNumber(row.emi), formatNumber(row.principalPaid), formatNumber(row.interest), formatNumber(row.balance)])];
    downloadCSV(rows, 'amortization-schedule.csv');
  });
  document.getElementById('exportLoanPdf').addEventListener('click', exportPDF);
  installBtn.addEventListener('click', handleInstallClick);

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    installBtn.disabled = false;
  });

  window.addEventListener('appinstalled', () => {
    installBtn.textContent = 'Installed';
    installBtn.disabled = true;
  });

  window.addEventListener('beforeunload', () => {
    localStorage.setItem(STORAGE_KEYS.lastPanel, lastLoanView);
  });
}

function init() {
  initTheme();
  registerServiceWorker();
  renderRecent();
  loadLastPanel();
  wireEvents();
}

init();
