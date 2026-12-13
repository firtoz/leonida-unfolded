import type { Archive } from "../../archives/archive.disk";
import { readRpf9PackedMember } from "../../archives/rpf9-boot";
import type { PreparedRpf9Directory } from "../../archives/rpf9-directory";
import type { openRpf9Preparer } from "../../archives/rpf9-prepare";
import { drawableNameKey } from "../assets/street-drawable-identity";
import { readBranchWind } from "./street-branch-wind";

const treeWindKey = BigInt(`0x${drawableNameKey("data/treewinddata")}`);
const directoryType = 0;
const branchDataType = 0x0b;

export async function openStreetTreeWind(
  archive: Archive,
  root: PreparedRpf9Directory,
  prepare: Awaited<ReturnType<typeof openRpf9Preparer>>,
) {
  for (let slot = 0; slot < root.layout.entryCount; slot++) {
    const mount = root.member(slot);
    if (mount?.type !== directoryType || mount.nameKey !== treeWindKey || mount.alternateBacking)
      continue;
    const base = mount.offset,
      end = base + mount.storedBytes;
    if (!mount.storedBytes || end > archive.file.size) return;
    const directory = await prepare(archive, base, mount.storedBytes);
    const models = new Map<bigint, number>();
    for (let i = 0; i < directory.layout.entryCount; i++) {
      const member = directory.member(i);
      if (member?.type === branchDataType && member.nameKey && !member.alternateBacking)
        models.set(member.nameKey, i);
    }
    return async (key: bigint) => {
      const index = models.get(key);
      if (index === undefined) return;
      return readBranchWind(
        await readRpf9PackedMember(archive, directory, index, prepare.processMember, { base, end }),
      );
    };
  }
}
