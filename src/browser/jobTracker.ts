import { IJobTracker, ErrorCategory } from "./interfaces";
import { randomUUID } from "node:crypto";

export interface JobRecord {
  id: string;
  workerId: string;
  domain: string;
  startTime: number;
  endTime?: number;
  success?: boolean;
  errorCategory?: ErrorCategory;
  result?: any;
}

export class JobTracker implements IJobTracker {
  private jobs: Map<string, JobRecord> = new Map();

  public startJob(workerId: string, domain: string): string {
    const id = randomUUID();
    this.jobs.set(id, {
      id,
      workerId,
      domain,
      startTime: Date.now()
    });
    return id;
  }

  public completeJob(jobId: string, success: boolean, result?: any): void {
    const job = this.jobs.get(jobId);
    if (!job) return;

    job.endTime = Date.now();
    job.success = success;
    job.result = result;
    
    // In Phase 5: we will push this job record to IStorageProvider or EventBus
  }

  public failJob(jobId: string, errorCategory: ErrorCategory): void {
    const job = this.jobs.get(jobId);
    if (!job) return;

    job.endTime = Date.now();
    job.success = false;
    job.errorCategory = errorCategory;
  }

  public getJob(jobId: string): JobRecord | undefined {
    return this.jobs.get(jobId);
  }
}
