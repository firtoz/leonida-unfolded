import {
  shadeSectorTerrainPage,
  type PreparedComposedPage,
  type PreparedSectorPage,
} from "./street-dynamic-terrain";
import type { StreetTextureImage } from "./street-terrain-material";
import type { StreetPipelineTrace } from "../inspection/street-pipeline-trace";
import { streetTexturePlanning } from "../streaming/street-streaming-constants";

export type OffloadSectorShade = (page: PreparedSectorPage) => Promise<StreetTextureImage | null>;
export type OffloadComposedShade = (
  page: PreparedComposedPage,
) => Promise<StreetTextureImage | null>;
export type AcquireTerrainShade = (() => Promise<() => void>) & {
  sectorPage?: OffloadSectorShade;
  composedPage?: OffloadComposedShade;
};

type QueuedJob = { id: string; rank: number; start: () => void };
type QueuedShade = QueuedJob & { remote?: () => void };

export class StreetTerrainScheduler {
  private readonly pendingInputs: QueuedJob[] = [];
  private readonly readyToShade: QueuedShade[] = [];
  private activeInputs = 0;
  private pageRanks?: ReadonlyMap<string, number>;
  private dispatchingShade = false;
  private shading = false;

  private helperBusy = false;

  constructor(
    private readonly trace?: StreetPipelineTrace,
    private offload?: OffloadSectorShade,
  ) {}

  setOffload(offload?: OffloadSectorShade) {
    this.offload = offload;
    this.dispatchShade();
    this.reportQueue();
  }

  setPageOrder(pages: readonly string[]) {
    const end = this.trace?.("Apply page order", pages[0] ?? "No planned pages");
    this.pageRanks = new Map(pages.map((id, index) => [id, index]));
    end?.();
  }

  private take<T extends QueuedJob>(jobs: T[], eligible?: (job: T) => boolean) {
    let best = -1;
    let bestRank = Infinity;
    const ranks = this.pageRanks;
    for (const [i, job] of jobs.entries()) {
      if (eligible && !eligible(job)) continue;
      // Work absent from the current view can still finish after visible pages.
      const rank = ranks ? (ranks.get(job.id) ?? ranks.size + Math.max(0, job.rank)) : job.rank;
      if (rank >= bestRank && best >= 0) continue;
      best = i;
      bestRank = rank;
    }
    return best >= 0 ? jobs.splice(best, 1)[0] : undefined;
  }

  run<T>(
    id: string,
    rank: number,
    prepare: (acquireShade: AcquireTerrainShade) => Promise<T>,
  ): Promise<T> {
    const completion = Promise.withResolvers<T>();
    const endInputQueue = this.trace?.("Wait for input slot", id);
    this.pendingInputs.push({
      id,
      rank,
      start: () => {
        endInputQueue?.();
        this.activeInputs++;
        let preparing = true;
        const releaseInputs = () => {
          if (!preparing) return;
          preparing = false;
          this.activeInputs--;
          this.fillInputs();
        };
        const queueShade = (remote?: () => void) => {
          const slot = Promise.withResolvers<(() => void) | null>();
          const endWait = this.trace?.("Wait for bake slot", id);
          this.readyToShade.push({
            id,
            rank,
            remote:
              remote &&
              (() => {
                endWait?.();
                slot.resolve(null);
                remote();
              }),
            start: () => {
              endWait?.();
              this.shading = true;
              this.reportQueue();
              let released = false;
              slot.resolve(() => {
                if (released) return;
                released = true;
                this.shading = false;
                this.dispatchShade();
                this.reportQueue();
              });
            },
          });
          releaseInputs();
          this.dispatchShade();
          return slot.promise;
        };
        const acquireShade: AcquireTerrainShade = async () => (await queueShade())!;
        if (this.offload) {
          acquireShade.sectorPage = (page) => {
            const result = Promise.withResolvers<StreetTextureImage | null>();
            const shadeLocally = async (release: () => void) => {
              const end = this.trace?.("Shade page pixels", id);
              try {
                return shadeSectorTerrainPage(page);
              } finally {
                end?.();
                release();
              }
            };
            void queueShade(() => {
              this.helperBusy = true;
              const end = this.trace?.("Wait for shade helper", id);
              void this.offload!(page)
                .catch(async () => shadeLocally(await acquireShade()))
                .then(result.resolve, result.reject)
                .finally(() => {
                  end?.();
                  this.helperBusy = false;
                  this.dispatchShade();
                  this.reportQueue();
                });
            }).then((release) => {
              if (release) return shadeLocally(release).then(result.resolve, result.reject);
            });
            return result.promise;
          };
        }
        void prepare(acquireShade)
          .finally(releaseInputs)
          .then(completion.resolve, completion.reject);
      },
    });
    this.fillInputs();
    return completion.promise;
  }

  private fillInputs() {
    while (
      this.activeInputs < streetTexturePlanning.terrainPagesInFlightAfterFirstBake &&
      this.pendingInputs.length
    )
      this.take(this.pendingInputs)?.start();
    this.reportQueue();
  }

  private dispatchShade() {
    if (!this.readyToShade.length || this.dispatchingShade) return;
    this.dispatchingShade = true;
    // Rank newly ready pages together. Start the helper before the synchronous local shade.
    setTimeout(() => {
      this.dispatchingShade = false;
      if (!this.shading) this.take(this.readyToShade)?.start();
      if (this.offload && !this.helperBusy)
        this.take(this.readyToShade, (job) => Boolean(job.remote))?.remote?.();
      this.reportQueue();
    }, 0);
  }

  private reportQueue() {
    if (!this.trace?.enabled) return;
    this.trace.snapshot?.({
      queue: "bake",
      state: this.shading
        ? "shading"
        : this.readyToShade.length
          ? "ready"
          : this.activeInputs
            ? "preparing-inputs"
            : "idle",
      waitingInputs: this.pendingInputs.length,
      preparing: this.activeInputs,
      inputLimit: streetTexturePlanning.terrainPagesInFlightAfterFirstBake,
      ready: this.readyToShade.length,
      helper: this.offload ? (this.helperBusy ? "assigned" : "idle") : undefined,
    });
  }
}
