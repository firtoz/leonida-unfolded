import {
  openStreetPipelineTrace,
  setStreetWorkerActivityTrace,
  streetPipelineClock,
  type StreetPipelineConnection,
  type StreetPipelineLane,
  type StreetPipelineMessage,
  type StreetPipelineStage,
  type StreetPipelineTrace,
} from "./street-pipeline-trace";

export type WorkerTraceInit = {
  kind: "explore-worker-trace";
  connection: StreetPipelineConnection;
  lane: StreetPipelineLane;
};

let workerConnection: StreetPipelineConnection | undefined;

export function setExploreWorkerConnection(connection: StreetPipelineConnection | undefined) {
  workerConnection = connection;
}

export function traceExploreWorker(worker: Worker, lane: StreetPipelineLane) {
  const connection = workerConnection;
  if (connection) {
    worker.postMessage({
      kind: "explore-worker-trace",
      connection,
      lane,
    } satisfies WorkerTraceInit);
    const terminate = worker.terminate.bind(worker);
    worker.terminate = () => {
      terminate();
      reportStoppedExploreWorker(workerConnection, lane);
    };
  }
  return worker;
}

export function reportStoppedExploreWorker(
  connection: StreetPipelineConnection | undefined,
  ...lanes: StreetPipelineLane[]
) {
  if (!connection?.enabled) return;
  const channel = new BroadcastChannel(connection.channel);
  for (const lane of lanes)
    channel.postMessage({
      kind: "queue",
      queue: "worker",
      lane,
      state: "stopped",
      at: streetPipelineClock(),
    } satisfies StreetPipelineMessage);
  channel.close();
}

let trace: StreetPipelineTrace | undefined;
let lane: StreetPipelineLane | undefined;
let jobs = 0;

export function reportExploreWorkerState() {
  if (lane && trace?.enabled)
    trace.snapshot?.({ queue: "worker", lane, state: jobs ? "active" : "idle" });
}

export function installExploreWorkerTrace(data: WorkerTraceInit): void {
  const workerTrace = openStreetPipelineTrace(data.connection, data.lane, reportExploreWorkerState);
  bindExploreWorkerTrace(workerTrace, data.lane);
}

export function bindExploreWorkerTrace(
  workerTrace: StreetPipelineTrace | undefined,
  workerLane: StreetPipelineLane,
) {
  lane = workerLane;
  trace = workerTrace;
  setStreetWorkerActivityTrace(trace);
  reportExploreWorkerState();
}

function finishExploreWorkerJob() {
  jobs--;
  reportExploreWorkerState();
}

export function beginExploreWorkerJob(stage: StreetPipelineStage, label: string | number) {
  // The count lets a live opt-in distinguish an already-running job from idle.
  jobs++;
  if (!trace?.enabled) return finishExploreWorkerJob;
  reportExploreWorkerState();
  const end = trace(stage, String(label));
  return () => {
    end();
    finishExploreWorkerJob();
  };
}
