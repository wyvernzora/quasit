import { workerData } from "node:worker_threads";

/** Ends this process once the one that started it is gone, whatever its main thread does. */
setInterval(() => {
  if (process.ppid !== workerData) {
    process.kill(process.pid, "SIGKILL");
  }
}, 500);
