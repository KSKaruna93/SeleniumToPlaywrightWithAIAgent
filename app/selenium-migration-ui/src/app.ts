// UI Application for Selenium to Playwright Migration Pipeline
console.log('App JS loaded');

// Load JSZip eagerly so it's ready by the time the user clicks download
const jszipScript = document.createElement('script');
jszipScript.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
document.head.appendChild(jszipScript);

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
  path: string;         // newPath from server
  originalPath: string;
  content: string;
  confidence: number;   // derived from confidenceReport
  conversionNotes: string[];
}

interface ConfidenceReport {
  totalFiles: number;
  highConfidenceFiles: number;
  lowConfidenceFiles: number;
  lowConfidenceItems: Array<{
    file: string;
    issue: string;
    confidence: number;
    recommendation: string;
  }>;
  overallConfidence: number;
  validationDate: string;
}

class SeleniumMigrationUI {
  private currentJob: MigrationJob | null = null;
  private statusUpdateInterval: any = null;
  private jobResults: any = null;
  private lastLoggedState: string = '';

  constructor() {
    this.initializeEventListeners();
  }

  private initializeEventListeners(): void {
    const jobForm = document.getElementById('job-form') as HTMLFormElement;
    if (jobForm) jobForm.addEventListener('submit', (e) => this.handleJobSubmit(e));

    const cancelBtn = document.getElementById('cancel-job-btn');
    if (cancelBtn) cancelBtn.addEventListener('click', () => this.cancelJob());

    const newJobBtn = document.getElementById('new-job-btn');
    if (newJobBtn) newJobBtn.addEventListener('click', () => this.resetToJobForm());

    const downloadOutputBtn = document.getElementById('download-output-btn');
    if (downloadOutputBtn) downloadOutputBtn.addEventListener('click', () => this.downloadOutput());

    const downloadReportBtn = document.getElementById('download-report-btn');
    if (downloadReportBtn) downloadReportBtn.addEventListener('click', () => this.downloadReport());

    const closeViewerBtn = document.getElementById('close-viewer-btn');
    if (closeViewerBtn) closeViewerBtn.addEventListener('click', () => this.closeFileViewer());
  }

  private handleJobSubmit(e: Event): void {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const repoUrl = (new FormData(form)).get('repoUrl') as string;
    if (!repoUrl) { this.showError('Please enter a valid GitHub repository URL.'); return; }
    this.submitJob(repoUrl);
  }

  private async submitJob(repoUrl: string): Promise<void> {
    try {
      const jobId = `job-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

      this.currentJob = {
        jobId, repoUrl, state: 'scanning',
        progress: { scanned: false, converted: false, validated: false },
      };

      this.showSection('status-section');
      this.updateJobIdDisplay(jobId);
      this.startStatusPolling();

      this.addLogEntry(`Job started: ${jobId}`);
      this.addLogEntry(`Repository: ${repoUrl}`);
      this.addLogEntry('Starting migration pipeline...');

      // Fire and forget — status polling tracks progress
      fetch('/api/migrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoUrl, jobId }),
      }).catch((err) => this.addLogEntry(`Pipeline error: ${err.message}`, 'error'));

    } catch (error: any) {
      this.showError(`Failed to submit job: ${error.message}`);
    }
  }

  private startStatusPolling(): void {
    if (this.statusUpdateInterval) clearInterval(this.statusUpdateInterval);
    this.statusUpdateInterval = setInterval(() => this.pollStatus(), 1500);
  }

  private async pollStatus(): Promise<void> {
    if (!this.currentJob) return;
    try {
      const res = await fetch(`/api/status?jobId=${encodeURIComponent(this.currentJob.jobId)}`);
      if (!res.ok) throw new Error('Failed to fetch status');
      const status = await res.json();
      this.handleStatusUpdate(status);
    } catch (error: any) {
      this.addLogEntry(`Error polling status: ${error.message}`, 'error');
    }
  }

  private handleStatusUpdate(status: any): void {
    if (!this.currentJob) return;

    // Update pipeline stage indicators
    this.updateStageStatus('stage-scanning',
      status.state === 'scanning' ? 'active' : status.progress?.scanned ? 'complete' : 'pending');
    this.updateStageStatus('stage-converting',
      status.state === 'converting' ? 'active' : status.progress?.converted ? 'complete' : 'pending');
    this.updateStageStatus('stage-validating',
      status.state === 'validating' ? 'active' : status.progress?.validated ? 'complete' : 'pending');

    // Only log each state once
    if (status.state !== this.lastLoggedState) {
      this.lastLoggedState = status.state;
      const messages: Record<string, [string, 'info' | 'success' | 'error']> = {
        scanning:   ['Scanning repository for Selenium tests...', 'info'],
        converting: ['Converting Selenium tests to Playwright TypeScript...', 'info'],
        validating: ['Validating converted files...', 'info'],
        escalated:  ['Migration complete — manual review required for low-confidence items.', 'error'],
        complete:   ['Migration completed successfully! 🎉', 'success'],
        error:      [`Pipeline failed: ${status.error}`, 'error'],
      };
      if (messages[status.state]) {
        this.addLogEntry(...messages[status.state]);
      }
    }

    if ((status.state === 'complete' || status.state === 'escalated') && !this.jobResults) {
      clearInterval(this.statusUpdateInterval);
      this.fetchAndShowResults(this.currentJob.jobId);
    }

    if (status.state === 'error') {
      clearInterval(this.statusUpdateInterval);
    }
  }

  private async fetchAndShowResults(jobId: string): Promise<void> {
    try {
      this.addLogEntry('Fetching converted files...');
      const res = await fetch(`/api/download/${encodeURIComponent(jobId)}`);
      if (!res.ok) throw new Error('Failed to fetch results');
      const data = await res.json();

      // Normalise files — attach confidence from report if available
      const reportItems = data.confidenceReport?.lowConfidenceItems || [];
      const lowConfMap: Record<string, number> = {};
      reportItems.forEach((item: any) => { lowConfMap[item.file] = item.confidence; });

      const files: ConvertedFile[] = (data.files || []).map((f: any) => ({
        path: f.path,
        originalPath: f.originalPath || f.path,
        content: f.content,
        conversionNotes: f.conversionNotes || [],
        // Use low-confidence value if flagged, otherwise high confidence
        confidence: lowConfMap[f.path] !== undefined ? lowConfMap[f.path]
          : (data.confidenceReport?.overallConfidence ?? 0.95),
      }));

      this.jobResults = { ...data, files };
      this.showResults(files, data.confidenceReport);
    } catch (error: any) {
      this.addLogEntry(`Error fetching results: ${error.message}`, 'error');
    }
  }

  private showResults(files: ConvertedFile[], report: ConfidenceReport): void {
    if (report) this.updateConfidenceReport(report);
    this.updateFilesList(files);
    this.showSection('results-section');
  }

  private updateConfidenceReport(report: ConfidenceReport): void {
    const set = (id: string, val: string) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    set('overall-confidence', `${Math.round(report.overallConfidence * 100)}%`);
    set('high-confidence-count', String(report.highConfidenceFiles));
    set('low-confidence-count', String(report.lowConfidenceFiles));

    if (report.lowConfidenceItems?.length > 0) {
      const section = document.getElementById('low-confidence-items');
      if (section) section.style.display = 'block';

      const list = document.getElementById('low-confidence-list');
      if (list) {
        list.innerHTML = '';
        report.lowConfidenceItems.forEach((item) => {
          const el = document.createElement('div');
          el.className = 'item';
          el.innerHTML = `
            <div class="item-file">⚠️ ${item.file}</div>
            <div class="item-issue">${item.issue}</div>
            <div class="item-issue">Confidence: ${Math.round(item.confidence * 100)}%</div>
            <div class="item-issue">→ ${item.recommendation}</div>
          `;
          list.appendChild(el);
        });
      }
    }
  }

  private updateFilesList(files: ConvertedFile[]): void {
    const filesList = document.getElementById('files-list');
    if (!filesList) return;

    filesList.innerHTML = '';

    if (!files || files.length === 0) {
      filesList.innerHTML = '<p style="padding:1rem;opacity:0.6">No converted files found.</p>';
      return;
    }

    files.forEach((file) => {
      const item = document.createElement('div');
      item.className = 'file-item';
      item.style.cursor = 'pointer';

      const confidencePct = Math.round(file.confidence * 100);
      const confidenceClass = file.confidence < 0.8 ? 'low' : '';

      item.innerHTML = `
        <span class="file-name" title="${file.path}">${file.path}</span>
        <div style="display:flex;align-items:center;gap:0.75rem">
          <span class="file-confidence ${confidenceClass}">${confidencePct}%</span>
          <button class="download-single-btn" title="Download this file" style="
            background:none;border:1px solid currentColor;border-radius:4px;
            padding:2px 8px;cursor:pointer;font-size:0.75rem;opacity:0.7
          ">⬇ Download</button>
        </div>
      `;

      // Click row → view file
      item.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).classList.contains('download-single-btn')) return;
        this.viewFile(file);
      });

      // Click download button → download single file
      const dlBtn = item.querySelector('.download-single-btn') as HTMLButtonElement;
      dlBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.downloadSingleFile(file);
      });

      filesList.appendChild(item);
    });
  }

  private viewFile(file: ConvertedFile): void {
    const viewer = document.getElementById('file-viewer');
    const title = document.getElementById('file-viewer-title');
    const content = document.getElementById('file-code-content');

    if (viewer && title && content) {
      title.textContent = file.path;
      content.textContent = file.content;
      viewer.style.display = 'flex';
    }
  }

  private closeFileViewer(): void {
    const viewer = document.getElementById('file-viewer');
    if (viewer) viewer.style.display = 'none';
  }

  // Download a single file directly
  private downloadSingleFile(file: ConvertedFile): void {
    const blob = new Blob([file.content], { type: 'text/plain' });
    const a = document.createElement('a');
    // Use just the filename part for the download
    const filename = file.path.split('/').pop() || file.path;
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // Download all converted files as a zip
  private async downloadOutput(): Promise<void> {
    const results = this.jobResults;
    if (!results?.files?.length) {
      alert('No converted files available to download.');
      return;
    }

    const JSZip = (window as any).JSZip;
    if (!JSZip) {
      // JSZip not loaded yet — fall back to downloading files individually
      this.addLogEntry('Downloading files individually (JSZip not ready)...', 'info');
      results.files.forEach((f: ConvertedFile) => this.downloadSingleFile(f));
      return;
    }

    const zip = new JSZip();
    results.files.forEach((f: ConvertedFile) => {
      // Preserve directory structure inside zip
      zip.file(f.path, f.content);
    });

    try {
      const blob = await zip.generateAsync({ type: 'blob' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `playwright-tests-${this.currentJob?.jobId || 'output'}.zip`;
      a.click();
      URL.revokeObjectURL(a.href);
      this.addLogEntry(`Downloaded ${results.files.length} files as ZIP.`, 'success');
    } catch (err: any) {
      this.addLogEntry(`ZIP download failed: ${err.message}`, 'error');
    }
  }

  // Download the confidence report as JSON
  private downloadReport(): void {
    const report = this.jobResults?.confidenceReport;
    if (!report) {
      alert('No confidence report available.');
      return;
    }
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `confidence-report-${this.currentJob?.jobId || 'report'}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  private cancelJob(): void {
    if (this.statusUpdateInterval) clearInterval(this.statusUpdateInterval);
    this.addLogEntry('Job cancelled by user.', 'error');
    this.resetToJobForm();
  }

  private resetToJobForm(): void {
    const form = document.getElementById('job-form') as HTMLFormElement;
    if (form) form.reset();
    this.currentJob = null;
    this.jobResults = null;
    this.lastLoggedState = '';
    this.showSection('job-form-section');
  }

  private updateStageStatus(stageId: string, status: 'pending' | 'active' | 'complete'): void {
    const stage = document.getElementById(stageId);
    if (!stage) return;
    stage.classList.remove('pending', 'active', 'complete');
    stage.classList.add(status);
    const statusEl = stage.querySelector('.stage-status');
    if (statusEl) statusEl.textContent = status.charAt(0).toUpperCase() + status.slice(1);
  }

  private addLogEntry(message: string, type: 'info' | 'success' | 'error' = 'info'): void {
    const logContent = document.getElementById('status-log-content');
    if (!logContent) return;
    const entry = document.createElement('p');
    entry.className = `log-entry ${type}`;
    entry.textContent = `[${new Date().toLocaleTimeString()}] ${message}`;
    logContent.appendChild(entry);
    logContent.scrollTop = logContent.scrollHeight;
  }

  private updateJobIdDisplay(jobId: string): void {
    const display = document.getElementById('job-id-display');
    if (display) display.textContent = `Job ID: ${jobId}`;
  }

  private showSection(sectionId: string): void {
    document.querySelectorAll('.section').forEach((s) => {
      s.classList.remove('active');
      (s as HTMLElement).style.display = 'none';
    });
    const section = document.getElementById(sectionId);
    if (section) {
      section.classList.add('active');
      (section as HTMLElement).style.display = 'block';
    }
  }

  private showError(message: string): void {
    const errorDiv = document.getElementById('form-error');
    if (errorDiv) {
      errorDiv.textContent = message;
      errorDiv.style.display = 'block';
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  new SeleniumMigrationUI();
});