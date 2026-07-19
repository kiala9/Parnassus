import type { WriterCodexTrace } from "./writer-codex-context.js";

type Assert<T extends true> = T;
type DroppedRecord = WriterCodexTrace["dropped"][number];

type _DroppedReasonRequired = Assert<
  undefined extends DroppedRecord["reason"] ? false : true
>;
type _DroppedLocationRequired = Assert<
  DroppedRecord extends { path: string } | { field: string } ? true : false
>;

export {};
