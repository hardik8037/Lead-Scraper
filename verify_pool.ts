import { browserPool } from "./src/browser";

async function verify() {
  console.log("==========================================");
  console.log("   VERIFYING BROWSER EXECUTION PLATFORM   ");
  console.log("==========================================");
  
  console.log("[1] Checking pool initialization...");
  const statusBefore = browserPool.getStatus();
  console.log("Status:", statusBefore);
  
  console.log("\n[2] Simulating 15 concurrent scraping tasks...");
  console.log("    (Since default poolSize is 5, exactly 5 should run immediately, and 10 should queue asynchronously)");
  
  const tasks = Array.from({ length: 15 }).map(async (_, i) => {
    // Acquire a browser from the queue
    const worker = await browserPool.acquire("test.com");
    console.log(`Task ${i+1} ACQUIRED worker ${worker.id.split('-')[0]}`);
    
    // Simulate scraping work (random 1-3 seconds)
    await new Promise(resolve => setTimeout(resolve, 1000 + Math.random() * 2000));
    
    // Release the worker back to the queue
    console.log(`Task ${i+1} RELEASING worker ${worker.id.split('-')[0]}`);
    worker.release();
  });

  // Watch the status while tasks run
  const interval = setInterval(() => {
    console.log("Realtime Status:", browserPool.getStatus());
  }, 1000);

  // Wait for all 15 tasks to finish
  await Promise.all(tasks);
  clearInterval(interval);
  
  console.log("\n[3] All tasks completed successfully!");
  console.log("Final Status:", browserPool.getStatus());
  
  console.log("\n[4] Shutting down pool...");
  await browserPool.closeAll();
  console.log("Verification complete.");
  process.exit(0);
}

verify().catch(console.error);
