import cron from "node-cron";
import { ScheduleRecord } from "./types";
import { listEnabledSchedules, touchScheduleRun } from "./storage/scheduleStore";

type CronTask = ReturnType<typeof cron.schedule>;

const tasks = new Map<string, CronTask>();
let triggerHandler: ((schedule: ScheduleRecord) => void | Promise<void>) | null = null;

function clearTasks(): void {
  for (const task of tasks.values()) task.stop();
  tasks.clear();
}

export function startScheduler(handler: (schedule: ScheduleRecord) => void | Promise<void>): void {
  triggerHandler = handler;
  reloadScheduler();
}

export function reloadScheduler(): void {
  clearTasks();
  if (!triggerHandler) return;

  for (const schedule of listEnabledSchedules()) {
    try {
      if (!cron.validate(schedule.cron)) {
        console.warn(`[scheduler] Skipping invalid cron for schedule ${schedule.id}`);
        continue;
      }

      const task = cron.schedule(
        schedule.cron,
        async () => {
          touchScheduleRun(schedule.id);
          await triggerHandler?.(schedule);
        },
        {
          timezone: schedule.timezone,
        }
      );
      tasks.set(schedule.id, task);
    } catch (error) {
      console.warn(
        `[scheduler] Failed to load schedule ${schedule.id}: ${error instanceof Error ? error.message : "Unknown error"}`
      );
    }
  }
}
