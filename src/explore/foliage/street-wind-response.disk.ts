import { Archive } from "../../archives/archive.disk";
import { readRpf9BootMember } from "../../archives/rpf9-boot";
import type { openRpf9Preparer } from "../../archives/rpf9-prepare";
import { windResponseLayout } from "./street-wind-constants";
import { readWindResponse } from "./street-wind-response";

export async function loadWindResponse(
  file: File,
  prepare: Awaited<ReturnType<typeof openRpf9Preparer>>,
) {
  const source = new Archive("data.rpf", file);
  const directory = await prepare(source, 0, file.size);
  const bytes = await readRpf9BootMember(
    source,
    directory,
    windResponseLayout.member,
    prepare.processMember,
  );
  return readWindResponse(bytes);
}
