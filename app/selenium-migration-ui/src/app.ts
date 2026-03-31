// UI Application for Selenium to Playwright Migration Pipeline
console.log('App JS loaded');

// Load JSZip eagerly so it's ready by the time the user clicks download
const jszipScript = document.createElement('script');
jszipScript.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
document.head.appendChild(jszipScript);

// ─── Constants ───────────────────────────────────────────────────────────────
const POLL_INTERVAL_MS = 1500;
const MAX_POLL_MS      = 30 * 60 * 1000; // 30-minute hard cap

// ─── Types ───────────────────────────────────────────────────────────────────

interface MigrationJob {
  jobId: string;
  repoUrl: string;
  state: string;
  progress: {
    scanned: boolean;
    converted: boolean;
    validated: boolean;
  };
}

interface ConvertedFile {
  path: string;
  originalPath: string;
  content: string;
  confidence: number;
  conversionNotes: string[];
  isScaffold?: boolean;
  fileType?: string;
}

interface ConfidenceReport {
  totalFiles: number;
  highConfidenceFiles: number;
  lowConfidenceFiles: number;
  lowConfidenceItems: Array<{
    file: string;
    issue: string;
    confidence: number;
    lineDetails?: Array<{ line: number; pattern: string }>;
    recommendation: string;
  }>;
  overallConfidence: number;
  validationDate: string;
  summary?: string;
}

// ─── SeleniumMigrationUI ─────────────────────────────────────────────────────

class SeleniumMigrationUI {
  private currentJob: MigrationJob | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private pollStart = 0;
  private jobResults: any = null;
  private lastLoggedState = '';
  private _allFiles: ConvertedFile[] = [];
  private _conversionCompleteLogged = false;

  constructor() {
    this._initListeners();
  }

  // ── DOM helpers ─────────────────────────────────────────────────────────────

  private _el(id: string): HTMLElement | null {
    return document.getElementById(id);
  }

  private _initListeners(): void {
    this._el('job-form')?.addEventListener('submit', (e) => this._handleSubmit(e));
    this._el('cancel-job-btn')?.addEventListener('click', () => this._cancelJob());
    this._el('new-job-btn')?.addEventListener('click', () => this._resetToForm());
    this._el('download-output-btn')?.addEventListener('click', () => this._downloadZip());
    this._el('download-report-btn')?.addEventListener('click', () => this._downloadReport());
    this._el('close-viewer-btn')?.addEventListener('click', () => this._closeViewer());
  }

  // ── Job submission ───────────────────────────────────────────────────────────

  private _handleSubmit(e: Event): void {
  e.preventDefault();

  // Hide any previous error
  const errEl = this._el('form-error');
  if (errEl) (errEl as HTMLElement).style.display = 'none';

  const rawUrl = (new FormData(e.target as HTMLFormElement)).get('repoUrl') as string;
  const repoUrl = rawUrl?.trim();

  if (!repoUrl) {
    this._showError('Please enter a GitHub repository URL.');
    return;
  }
  if (rawUrl !== repoUrl) {
    this._showError('URL must not have leading or trailing spaces. Please remove them and try again.');
    return;
  }
  if (/\s/.test(repoUrl)) {
    this._showError('URL must not contain spaces.');
    return;
  }
  if (!repoUrl.startsWith('https://github.com/')) {
    this._showError('Please enter a valid GitHub URL starting with https://github.com/');
    return;
  }

  this._submitJob(repoUrl);
}

  private async _submitJob(repoUrl: string): Promise<void> {
    try {
      const jobId = `job-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

      this.currentJob = {
        jobId, repoUrl, state: 'pending',
        progress: { scanned: false, converted: false, validated: false },
      };

      this._showSection('status-section');
      this._updateJobIdDisplay(jobId);
      this._startPolling();

      this._log(`Job started: ${jobId}`);
      this._log(`Repository: ${repoUrl}`);
      this._log('Starting migration pipeline...');

      // Fire-and-forget — polling tracks progress
      fetch('/api/migrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoUrl, jobId }),
      }).catch((err: any) => this._log(`Pipeline error: ${err.message}`, 'error'));

    } catch (err: any) {
      this._showError(`Failed to submit job: ${err.message}`);
    }
  }

  // ── Polling ──────────────────────────────────────────────────────────────────

  private _startPolling(): void {
    this._stopPolling();
    this.pollStart = Date.now();
    this.pollTimer = setInterval(() => this._poll(), POLL_INTERVAL_MS);
    this._poll(); // immediate first tick
  }

  private _stopPolling(): void {
    if (this.pollTimer) { clearInterval(this.pollTimer); this.pollTimer = null; }
  }

  private async _poll(): Promise<void> {
    if (!this.currentJob) { this._stopPolling(); return; }

    if (Date.now() - this.pollStart > MAX_POLL_MS) {
      this._stopPolling();
      this._log('Polling timed out after 30 minutes.', 'error');
      return;
    }

    try {
      const res = await fetch(`/api/status?jobId=${encodeURIComponent(this.currentJob.jobId)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const status = await res.json();
      this._handleStatusUpdate(status);
    } catch (err: any) {
      // Non-fatal — keep polling
      console.warn('[poll]', err.message);
    }
  }

  // ── Status update ────────────────────────────────────────────────────────────

  private _handleStatusUpdate(status: any): void {
    if (!this.currentJob) return;

    const state: string = status.state || 'pending';

    // Progress by type breakdown
    if (status.progressByType) this._renderProgressByType(status.progressByType);

    // Stage indicators — driven purely by state name so they are always sequential.
    // Never use progress booleans here: they can arrive out of order if a poll
    // catches a state transition mid-flight, causing stages to jump (e.g. showing
    // validating as active before scanning is marked complete).
    //
    // State order: pending → scanning → converting → validating → complete/escalated/error
    const STATE_ORDER = ['pending', 'scanning', 'converting', 'validating', 'complete', 'escalated', 'error'];
    const stateIdx = STATE_ORDER.indexOf(state);

    const stageStatus = (stageState: string): 'pending' | 'active' | 'complete' => {
      const idx = STATE_ORDER.indexOf(stageState);
      if (stateIdx < idx)  return 'pending';   // haven't reached this stage yet
      if (stateIdx === idx) return 'active';    // currently in this stage
      return 'complete';                        // already past this stage
    };

    // For terminal states (complete/escalated/error) all stages that ran are complete.
    // Special case: state can be 'converting' but conversion already finished
    // (conversionComplete flag) — show converting as complete, validating as pending.
    const isTerminal        = ['complete', 'escalated', 'error'].includes(state);
    const conversionDone    = isTerminal || state === 'validating' || status.conversionComplete === true;
    const scanDone          = isTerminal || stateIdx > STATE_ORDER.indexOf('scanning');

    this._updateStage('stage-scanning',
      scanDone       ? 'complete' : state === 'scanning' ? 'active' : 'pending');
    this._updateStage('stage-converting',
      isTerminal || state === 'validating' ? 'complete'
        : state === 'converting' && status.conversionComplete ? 'complete'
        : state === 'converting' ? 'active'
        : stateIdx > STATE_ORDER.indexOf('converting') ? 'complete' : 'pending');
    this._updateStage('stage-validating',
      isTerminal     ? 'complete' : state === 'validating' ? 'active' : 'pending');

    // Progress bar
    this._setProgress(state);

    // Log conversion-complete once when the flag arrives (state stays 'converting')
    if (state === 'converting' && status.conversionComplete && !this._conversionCompleteLogged) {
      this._conversionCompleteLogged = true;
      this._log('Conversion complete — starting validation...', 'success');
    }

    // Log each state transition once
    if (state !== this.lastLoggedState) {
      this.lastLoggedState = state;
      const msgs: Record<string, [string, 'info' | 'success' | 'error']> = {
        scanning:   ['Scanning repository for Selenium tests...', 'info'],
        converting: ['Converting Selenium tests to Playwright TypeScript...', 'info'],
        validating: ['Validating converted files...', 'info'],
        escalated:  ['Migration complete — manual review required for low-confidence items.', 'error'],
        complete:   ['Migration completed successfully! 🎉', 'success'],
        error:      [`Pipeline failed: ${status.error || 'unknown error'}`, 'error'],
      };
      if (msgs[state]) this._log(...msgs[state]);
    }

    // Terminal states
    if ((state === 'complete' || state === 'escalated') && !this.jobResults) {
      this._stopPolling();
      this._fetchAndShowResults(this.currentJob.jobId, state);
    }
    if (state === 'error') {
      this._stopPolling();
    }
  }

  // ── Progress bar ─────────────────────────────────────────────────────────────

  private _setProgress(state: string): void {
    const pct: Record<string, number> = {
      pending: 5, scanning: 25, converting: 60,
      validating: 85, complete: 100, escalated: 100, error: 100,
    };
    const fill = this._el('progress-fill');
    if (fill) (fill as HTMLElement).style.width = `${pct[state] ?? 5}%`;
  }

  private _renderProgressByType(progressByType: Record<string, { total: number; done: number }>): void {
    const container = this._el('progress-by-type');
    if (!container) return;
    container.innerHTML = Object.entries(progressByType)
      .map(([type, val]) =>
        `<span><b>${type[0].toUpperCase() + type.slice(1)}</b>: ${val.done}/${val.total}</span>`)
      .join(' &nbsp;·&nbsp; ');
  }

  // ── Fetch results ────────────────────────────────────────────────────────────

  private async _fetchAndShowResults(jobId: string, state: string): Promise<void> {
    try {
      this._log('Fetching converted files...');

      // NOTE: Do NOT use encodeURIComponent on jobId here — it corrupts the path
      // and can cause the server to miss the ?format param, returning gzip instead of JSON.
      const res = await fetch(`/api/download/${jobId}?format=json`);

      // Guard against gzip response (server misconfiguration safety net)
      const contentType = res.headers.get('Content-Type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error(
          `Server returned ${contentType || 'unknown content type'} instead of JSON. ` +
          `Check server logs for /api/download format detection.`
        );
      }

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error((errData as any).error || `HTTP ${res.status}`);
      }

      const data = await res.json();

      // Build per-file confidence from low-confidence annotations
      const lowConfMap: Record<string, number> = {};
      (data.confidenceReport?.lowConfidenceItems || []).forEach((item: any) => {
        lowConfMap[item.file] = item.confidence;
      });

      const globalConf: number = data.confidenceReport?.overallConfidence ?? 0.95;

      const files: ConvertedFile[] = (data.files || []).map((f: any) => ({
        path:            f.path,
        originalPath:    f.originalPath || f.path,
        content:         f.content || '',
        isScaffold:      f.isScaffold || false,
        fileType:        f.fileType || (f.isScaffold ? 'scaffold' : 'test'),
        conversionNotes: f.conversionNotes || [],
        confidence:      lowConfMap[f.path] !== undefined ? lowConfMap[f.path] : globalConf,
      }));

      this.jobResults = { ...data, files };
      this._allFiles  = files;

      this._showResults(files, data.confidenceReport, state);

    } catch (err: any) {
      this._log(`Error fetching results: ${err.message}`, 'error');
    }
  }

  // ── Render results ───────────────────────────────────────────────────────────

  private _showResults(files: ConvertedFile[], report: ConfidenceReport, state: string): void {
    if (report) this._renderConfidenceReport(report, state);
    this._renderFileFilterControls(files);
    this._renderFileTypeBreakdown(files);
    this._renderProjectStructure(files);
    this._renderFilesList(files);

    const hl = this._el('results-headline');
    if (hl) hl.textContent = state === 'escalated'
      ? '⚠ Migration complete — review required'
      : '✓ Migration complete';

    this._showSection('results-section');
  }

  private _renderConfidenceReport(report: ConfidenceReport, state: string): void {
    const set = (id: string, val: string) => {
      const el = this._el(id);
      if (el) el.textContent = val;
    };

    const pct = Math.round((report.overallConfidence || 0) * 100);
    set('overall-confidence', `${pct}%`);
    set('high-confidence-count', String(report.highConfidenceFiles ?? 0));
    set('low-confidence-count',  String(report.lowConfidenceFiles  ?? 0));

    // Confidence gauge bar
    const gauge = this._el('confidence-gauge-fill');
    if (gauge) {
      (gauge as HTMLElement).style.width = `${pct}%`;
      (gauge as HTMLElement).style.background =
        pct >= 80 ? '#22c55e' : pct >= 60 ? '#f59e0b' : '#ef4444';
    }

    // Summary text
    if (report.summary) {
      const sumEl = this._el('confidence-summary');
      if (sumEl) sumEl.textContent = report.summary;
    }

    // Low-confidence annotations
    const lcSection = this._el('low-confidence-items');
    const lcList    = this._el('low-confidence-list');
    if (report.lowConfidenceItems?.length > 0 && lcSection && lcList) {
      lcSection.style.display = 'block';
      lcList.innerHTML = '';
      report.lowConfidenceItems.forEach((item) => {
        const el = document.createElement('div');
        el.className = 'item';
        el.innerHTML = `
          <div class="item-file">⚠️ ${item.file}</div>
          <div class="item-issue">${item.issue}</div>
          <div class="item-issue">Confidence: ${Math.round(item.confidence * 100)}%</div>
          ${item.lineDetails?.length
            ? `<div class="item-issue" style="font-size:0.8em;opacity:0.75">
                Lines: ${item.lineDetails.map(d => `${d.line} (${d.pattern})`).join(', ')}
               </div>`
            : ''}
          <div class="item-issue">→ ${item.recommendation}</div>
        `;
        lcList.appendChild(el);
      });
    }
  }

  // ── File filter controls ─────────────────────────────────────────────────────

  private _renderFileFilterControls(files: ConvertedFile[]): void {
    const controls = this._el('file-filter-controls');
    if (!controls) return;

    const types = [...new Set(files.map(f => f.fileType || 'other'))];
    controls.innerHTML = types.map(type =>
      `<label style="margin-right:1em">
         <input type="checkbox" id="filter-type-${type}" data-type="${type}" checked>
         ${type[0].toUpperCase() + type.slice(1)}
       </label>`
    ).join('') +
    `<button id="select-all-types"  style="margin-left:1em">All</button>
     <button id="select-none-types" style="margin-left:0.5em">None</button>
     <button id="export-selected-btn" class="btn btn-primary" style="margin-left:2em">Export Selected</button>`;

    types.forEach(type => {
      this._el(`filter-type-${type}`)?.addEventListener('change', () => this._applyFilter(files));
    });
    this._el('select-all-types')?.addEventListener('click', () => {
      types.forEach(t => { const cb = this._el(`filter-type-${t}`) as HTMLInputElement; if (cb) cb.checked = true; });
      this._applyFilter(files);
    });
    this._el('select-none-types')?.addEventListener('click', () => {
      types.forEach(t => { const cb = this._el(`filter-type-${t}`) as HTMLInputElement; if (cb) cb.checked = false; });
      this._applyFilter(files);
    });
    this._el('export-selected-btn')?.addEventListener('click', () => this._exportSelected(files));
  }

  private _applyFilter(files: ConvertedFile[]): void {
    const types = [...new Set(files.map(f => f.fileType || 'other'))];
    const selected = types.filter(t => (this._el(`filter-type-${t}`) as HTMLInputElement)?.checked);
    const filtered = files.filter(f => selected.includes(f.fileType || 'other'));
    this._renderFilesList(filtered);
    this._renderFileTypeBreakdown(filtered);
  }

  // ── File type breakdown ──────────────────────────────────────────────────────

  private _renderFileTypeBreakdown(files: ConvertedFile[]): void {
    const breakdown: Record<string, number> = {};
    files.forEach(f => {
      const t = f.fileType || 'other';
      breakdown[t] = (breakdown[t] || 0) + 1;
    });

    const container = this._el('file-type-breakdown');
    if (!container) return;
    container.innerHTML = Object.entries(breakdown)
      .map(([t, n]) => `<span><b>${t[0].toUpperCase() + t.slice(1)}</b>: ${n}</span>`)
      .join(' &nbsp;·&nbsp; ');
  }

  // ── Project structure tree ───────────────────────────────────────────────────

  private _renderProjectStructure(files: ConvertedFile[]): void {
    const container = this._el('project-structure');
    if (!container) return;

    const tree: any = {};
    files.forEach(f => {
      const parts = f.path.split('/');
      let node = tree;
      parts.forEach((part, i) => {
        if (!node[part]) node[part] = i === parts.length - 1 ? null : {};
        if (node[part] !== null) node = node[part];
      });
    });

    const render = (node: any): string => {
      if (!node) return '';
      return '<ul style="margin-left:1.2em;padding:0">' +
        Object.keys(node).map(k =>
          `<li style="list-style:none">${node[k] === null ? '📄' : '📁'} ${k}${render(node[k])}</li>`
        ).join('') +
        '</ul>';
    };

    container.innerHTML = render(tree);
  }

  // ── Files list ───────────────────────────────────────────────────────────────

  private _renderFilesList(files: ConvertedFile[]): void {
    const list = this._el('files-list');
    if (!list) return;

    if (!files.length) {
      list.innerHTML = '<p style="padding:1rem;opacity:0.6">No files match the current filter.</p>';
      return;
    }

    list.innerHTML = '';
    files.forEach(file => {
      const item = document.createElement('div');
      item.className = 'file-item';
      item.style.cursor = 'pointer';

      const pct = Math.round(file.confidence * 100);
      const lowClass = file.confidence < 0.8 ? 'low' : '';

      item.innerHTML = `
        <span class="file-name" title="${file.path}">${file.path}</span>
        <div style="display:flex;align-items:center;gap:0.75rem">
          <span class="file-confidence ${lowClass}">${pct}%</span>
          <button class="download-single-btn" title="Download this file"
            style="background:none;border:1px solid currentColor;border-radius:4px;
                   padding:2px 8px;cursor:pointer;font-size:0.75rem;opacity:0.7">
            ⬇ Download
          </button>
        </div>`;

      item.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).classList.contains('download-single-btn')) return;
        this._viewFile(file);
      });
      item.querySelector('.download-single-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        this._downloadSingle(file);
      });

      list.appendChild(item);
    });
  }

  // ── File viewer ──────────────────────────────────────────────────────────────

  private _viewFile(file: ConvertedFile): void {
    const viewer  = this._el('file-viewer');
    const title   = this._el('file-viewer-title');
    const content = this._el('file-code-content');
    if (viewer && title && content) {
      title.textContent   = file.path;
      content.textContent = file.content;
      (viewer as HTMLElement).style.display = 'flex';
    }
  }

  private _closeViewer(): void {
    const viewer = this._el('file-viewer');
    if (viewer) (viewer as HTMLElement).style.display = 'none';
  }

  // ── Downloads ────────────────────────────────────────────────────────────────

  private _downloadSingle(file: ConvertedFile): void {
    const blob = new Blob([file.content], { type: 'text/plain' });
    const a    = document.createElement('a');
    a.href     = URL.createObjectURL(blob);
    a.download = file.path.split('/').pop() || file.path;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  private async _downloadZip(): Promise<void> {
    const files = this.jobResults?.files as ConvertedFile[] | undefined;
    if (!files?.length) { alert('No converted files available.'); return; }

    const JSZip = (window as any).JSZip;
    if (!JSZip) {
      this._log('Downloading files individually (JSZip not ready)...', 'info');
      files.forEach(f => this._downloadSingle(f));
      return;
    }

    try {
      const zip = new JSZip();
      files.forEach(f => zip.file(f.path, f.content));
      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      const a    = document.createElement('a');
      a.href     = URL.createObjectURL(blob);
      a.download = `playwright-tests-${this.currentJob?.jobId || 'output'}.zip`;
      a.click();
      URL.revokeObjectURL(a.href);
      this._log(`Downloaded ${files.length} files as ZIP.`, 'success');
    } catch (err: any) {
      this._log(`ZIP download failed: ${err.message}`, 'error');
    }
  }

  private async _exportSelected(files: ConvertedFile[]): Promise<void> {
    const types    = [...new Set(files.map(f => f.fileType || 'other'))];
    const selected = types.filter(t => (this._el(`filter-type-${t}`) as HTMLInputElement)?.checked);
    const filtered = files.filter(f => selected.includes(f.fileType || 'other'));
    if (!filtered.length) { alert('No files selected for export.'); return; }

    const JSZip = (window as any).JSZip;
    if (!JSZip) { alert('JSZip not loaded.'); return; }

    try {
      const zip = new JSZip();
      filtered.forEach(f => zip.file(f.path, f.content));
      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      const a    = document.createElement('a');
      a.href     = URL.createObjectURL(blob);
      a.download = 'playwright-selected-files.zip';
      a.click();
      URL.revokeObjectURL(a.href);
      this._log(`Exported ${filtered.length} selected files as ZIP.`, 'success');
    } catch (err: any) {
      this._log(`Export failed: ${err.message}`, 'error');
    }
  }

  private _downloadReport(): void {
    const report = this.jobResults?.confidenceReport;
    if (!report) { alert('No confidence report available.'); return; }
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const a    = document.createElement('a');
    a.href     = URL.createObjectURL(blob);
    a.download = `confidence-report-${this.currentJob?.jobId || 'report'}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // ── UI helpers ───────────────────────────────────────────────────────────────

  private _cancelJob(): void {
    this._stopPolling();
    this._log('Job cancelled by user.', 'error');
    this._resetToForm();
  }

  private _resetToForm(): void {
    (this._el('job-form') as HTMLFormElement)?.reset();
    this.currentJob              = null;
    this.jobResults              = null;
    this.lastLoggedState         = '';
    this._allFiles               = [];
    this._conversionCompleteLogged = false;
    const errEl = this._el('form-error');
if (errEl) { errEl.textContent = ''; (errEl as HTMLElement).style.display = 'none'; }
this._showSection('job-form-section');
    this._showSection('job-form-section');
  }

  private _updateStage(id: string, status: 'pending' | 'active' | 'complete'): void {
    const el = this._el(id);
    if (!el) return;
    el.classList.remove('pending', 'active', 'complete');
    el.classList.add(status);
    const label = el.querySelector('.stage-status');
    if (label) label.textContent = status[0].toUpperCase() + status.slice(1);
  }

  private _log(message: string, type: 'info' | 'success' | 'error' = 'info'): void {
    const log = this._el('status-log-content');
    if (!log) return;
    const entry = document.createElement('p');
    entry.className = `log-entry ${type}`;
    entry.textContent = `[${new Date().toLocaleTimeString()}] ${message}`;
    log.appendChild(entry);
    log.scrollTop = log.scrollHeight;
  }

  private _updateJobIdDisplay(jobId: string): void {
    const el = this._el('job-id-display');
    if (el) el.textContent = `Job ID: ${jobId}`;
  }

  private _showSection(id: string): void {
    document.querySelectorAll<HTMLElement>('.section').forEach(s => {
      s.classList.remove('active');
      s.style.display = 'none';
    });
    const section = this._el(id) as HTMLElement | null;
    if (section) {
      section.classList.add('active');
      section.style.display = 'block';
    }
  }

  private _showError(message: string): void {
    const el = this._el('form-error');
    if (el) { el.textContent = message; (el as HTMLElement).style.display = 'block'; }
  }
}

// ─── Boot ─────────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  new SeleniumMigrationUI();
});