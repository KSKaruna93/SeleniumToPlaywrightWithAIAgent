// UI Application for Selenium to Playwright Migration Pipeline
// Handles job submission, status tracking, and results display

console.log('App JS loaded');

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

  constructor() {
    this.initializeEventListeners();
  }

  private initializeEventListeners(): void {
    // Job form submission
    const jobForm = document.getElementById('job-form') as HTMLFormElement;
    if (jobForm) {
      jobForm.addEventListener('submit', (e) => this.handleJobSubmit(e));
    }

    // Cancel job button
    const cancelBtn = document.getElementById('cancel-job-btn');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => this.cancelJob());
    }

    // New job button
    const newJobBtn = document.getElementById('new-job-btn');
    if (newJobBtn) {
      newJobBtn.addEventListener('click', () => this.resetToJobForm());
    }

    // Download buttons
    const downloadOutputBtn = document.getElementById('download-output-btn');
    if (downloadOutputBtn) {
      downloadOutputBtn.addEventListener('click', () => this.downloadOutput());
    }

    const downloadReportBtn = document.getElementById('download-report-btn');
    if (downloadReportBtn) {
      downloadReportBtn.addEventListener('click', () => this.downloadReport());
    }

    // File viewer close button
    const closeViewerBtn = document.getElementById('close-viewer-btn');
    if (closeViewerBtn) {
      closeViewerBtn.addEventListener('click', () => this.closeFileViewer());
    }
  }

  private handleJobSubmit(e: Event): void {
    e.preventDefault();

    const form = e.target as HTMLFormElement;
    const formData = new FormData(form);
    // Hardcoded repo URL for testing
    const repoUrl = "https://github.com/KSKaruna93/selenium_testng_POM.git";

    if (!repoUrl) {
      this.showError('Please enter a repository URL');
      return;
    }

    this.submitJob(repoUrl);
  }

  private async submitJob(repoUrl: string): Promise<void> {
    try {
      // Generate job ID
      const jobId = `job-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

      // Create job object
      this.currentJob = {
        jobId,
        repoUrl,
        state: 'scanning',
        progress: {
          scanned: false,
          converted: false,
          validated: false,
        },
      };

      // Switch to status view
      this.showSection('status-section');
      this.updateJobIdDisplay(jobId);

      // Start polling for status updates
      this.startStatusPolling();

      // Log initial event
      this.addLogEntry(`Job started: ${jobId}`);
      this.addLogEntry(`Repository: ${repoUrl}`);
      this.addLogEntry('Scanning repository...');

      // Start migration pipeline via orchestrator
      await this.startMigrationPipeline(repoUrl, jobId);
    } catch (error: any) {
      this.showError(`Failed to submit job: ${error.message}`);
    }
  }

  private async startMigrationPipeline(repoUrl: string, jobId: string): Promise<void> {
    try {
      // POST to orchestrator API endpoint
      const res = await fetch('/api/migrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoUrl, jobId })
      });
      if (!res.ok) throw new Error('Failed to start migration pipeline');
      // No need to await result here; status polling will pick up progress
    } catch (error: any) {
      this.showError(`Failed to start migration: ${error.message}`);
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
      if (!res.ok) throw new Error('Failed to fetch job status');
      const status = await res.json();
      this.handleStatusUpdate(status);
    } catch (error: any) {
      this.addLogEntry(`Error polling status: ${error.message}`, 'error');
    }
  }

  private handleStatusUpdate(status: any): void {
    if (!this.currentJob) return;
    // Update pipeline stages
    this.updateStageStatus('stage-scanning', status.state === 'scanning' ? 'active' : status.progress?.scanned ? 'complete' : 'pending');
    this.updateStageStatus('stage-converting', status.state === 'converting' ? 'active' : status.progress?.converted ? 'complete' : 'pending');
    this.updateStageStatus('stage-validating', status.state === 'validating' ? 'active' : status.progress?.validated ? 'complete' : 'pending');

    // Log state transitions
    if (status.state === 'scanning') this.addLogEntry('Scanning repository...');
    if (status.state === 'converting') this.addLogEntry('Converting Selenium tests to Playwright...');
    if (status.state === 'validating') this.addLogEntry('Validating converted files...');
    if (status.state === 'escalated') this.addLogEntry('Manual review required for low-confidence items', 'error');
    if (status.state === 'complete') this.addLogEntry('Migration job completed successfully!', 'success');
    if (status.state === 'error') this.addLogEntry(`Pipeline failed: ${status.error}`, 'error');

    // If complete or escalated, fetch results
    if ((status.state === 'complete' || status.state === 'escalated') && !this.jobResults) {
      this.fetchResults(this.currentJob.jobId);
      if (this.statusUpdateInterval) {
        clearInterval(this.statusUpdateInterval);
      }
    }
  }

  private async fetchResults(jobId: string): Promise<void> {
    try {
      const res = await fetch(`/api/results?jobId=${encodeURIComponent(jobId)}`);
      if (!res.ok) throw new Error('Failed to fetch results');
      const results = await res.json();
      this.jobResults = results;
      this.showResults();
    } catch (error: any) {
      this.addLogEntry(`Error fetching results: ${error.message}`, 'error');
    }
  }

  private updateStageStatus(stageId: string, status: 'pending' | 'active' | 'complete'): void {
    const stage = document.getElementById(stageId);
    if (!stage) return;

    stage.classList.remove('pending', 'active', 'complete');
    stage.classList.add(status);

    const statusElement = stage.querySelector('.stage-status');
    if (statusElement) {
      statusElement.textContent = status.charAt(0).toUpperCase() + status.slice(1);
    }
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
    if (display) {
      display.textContent = `Job ID: ${jobId}`;
    }
  }

  private showResults(): void {
    // Stop polling
    if (this.statusUpdateInterval) {
      clearInterval(this.statusUpdateInterval);
    }

    // Use real results if available, otherwise fallback to mock
    const results = this.jobResults || this.generateMockResults();

    // Update confidence report
    this.updateConfidenceReport(results.confidenceReport);

    // Update converted files list
    this.updateFilesList(results.convertedFiles);

    // Switch to results view
    this.showSection('results-section');
  }

  private generateMockResults(): any {
    return {
      confidenceReport: {
        totalFiles: 5,
        highConfidenceFiles: 3,
        lowConfidenceFiles: 2,
        lowConfidenceItems: [
          {
            file: 'tests/complex-interaction.spec.ts',
            issue: 'Complex shadow DOM interaction detected',
            confidence: 0.65,
            recommendation: 'Manual review recommended for shadow DOM handling',
          },
          {
            file: 'tests/legacy-api.spec.ts',
            issue: 'Deprecated Selenium API usage',
            confidence: 0.72,
            recommendation: 'Verify modern Playwright equivalent',
          },
        ],
        overallConfidence: 0.82,
        validationDate: new Date().toISOString(),
      },
      convertedFiles: [
        {
          path: 'tests/login.spec.ts',
          confidence: 0.95,
          content: '// Converted Playwright test for login functionality',
        },
        {
          path: 'tests/dashboard.spec.ts',
          confidence: 0.88,
          content: '// Converted Playwright test for dashboard',
        },
        {
          path: 'tests/complex-interaction.spec.ts',
          confidence: 0.65,
          content: '// Converted Playwright test with shadow DOM',
        },
        {
          path: 'tests/api-integration.spec.ts',
          confidence: 0.92,
          content: '// Converted Playwright test for API integration',
        },
        {
          path: 'tests/legacy-api.spec.ts',
          confidence: 0.72,
          content: '// Converted Playwright test from legacy API',
        },
      ],
    };
  }

  private updateConfidenceReport(report: ConfidenceReport): void {
    // Update stats
    const overallConfidence = document.getElementById('overall-confidence');
    if (overallConfidence) {
      overallConfidence.textContent = `${Math.round(report.overallConfidence * 100)}%`;
    }

    const highConfidenceCount = document.getElementById('high-confidence-count');
    if (highConfidenceCount) {
      highConfidenceCount.textContent = report.highConfidenceFiles.toString();
    }

    const lowConfidenceCount = document.getElementById('low-confidence-count');
    if (lowConfidenceCount) {
      lowConfidenceCount.textContent = report.lowConfidenceFiles.toString();
    }

    // Show low confidence items if any
    if (report.lowConfidenceItems.length > 0) {
      const section = document.getElementById('low-confidence-items');
      if (section) {
        section.style.display = 'block';

        const list = document.getElementById('low-confidence-list');
        if (list) {
          list.innerHTML = '';
          report.lowConfidenceItems.forEach((item) => {
            const itemEl = document.createElement('div');
            itemEl.className = 'item';
            itemEl.innerHTML = `
              <div class="item-file">⚠️ ${item.file}</div>
              <div class="item-issue">${item.issue}</div>
              <div class="item-issue">Confidence: ${Math.round(item.confidence * 100)}%</div>
              <div class="item-issue">→ ${item.recommendation}</div>
            `;
            list.appendChild(itemEl);
          });
        }
      }
    }
  }

  private updateFilesList(files: any[]): void {
    const filesList = document.getElementById('files-list');
    if (!filesList) return;

    filesList.innerHTML = '';

    files.forEach((file) => {
      const fileItem = document.createElement('div');
      fileItem.className = 'file-item';

      const confidenceClass = file.confidence < 0.8 ? 'low' : '';
      const confidenceText = `${Math.round(file.confidence * 100)}%`;

      fileItem.innerHTML = `
        <span class="file-name">${file.path}</span>
        <span class="file-confidence ${confidenceClass}">${confidenceText}</span>
      `;

      fileItem.addEventListener('click', () => this.viewFile(file));
      filesList.appendChild(fileItem);
    });
  }

  private viewFile(file: any): void {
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
    if (viewer) {
      viewer.style.display = 'none';
    }
  }

  private downloadOutput(): void {
    // Download all converted files as a zip (if available)
    if (!this.jobResults || !this.jobResults.convertedFiles) {
      alert('No output available to download.');
      return;
    }
    // @ts-ignore
    const zip = new (window as any).JSZip();
    this.jobResults.convertedFiles.forEach((file: any) => {
      zip.file(file.path, file.content);
    });
    zip.generateAsync({ type: 'blob' }).then((blob: Blob) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'playwright-output.zip';
      a.click();
    });
  }

  private downloadReport(): void {
    // Download confidence report as JSON
    if (!this.jobResults || !this.jobResults.confidenceReport) {
      alert('No report available to download.');
      return;
    }
    const blob = new Blob([JSON.stringify(this.jobResults.confidenceReport, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'confidence-report.json';
    a.click();
  }

  private cancelJob(): void {
    if (this.statusUpdateInterval) {
      clearInterval(this.statusUpdateInterval);
    }
    this.addLogEntry('Job cancelled by user', 'error');
    this.resetToJobForm();
  }

  private resetToJobForm(): void {
    const form = document.getElementById('job-form') as HTMLFormElement;
    if (form) {
      form.reset();
    }
    this.currentJob = null;
    this.jobResults = null;
    this.showSection('job-form-section');
  }

  private showSection(sectionId: string): void {
    // Hide all sections
    const sections = document.querySelectorAll('.section');
    sections.forEach((section) => {
      section.classList.remove('active');
      (section as HTMLElement).style.display = 'none';
    });

    // Show selected section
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

// Add JSZip for downloads
const script = document.createElement('script');
script.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
document.head.appendChild(script);

// Initialize UI when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  new SeleniumMigrationUI();
});
