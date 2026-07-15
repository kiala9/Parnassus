/**
 * PipelineDraftEvent — Ship 5 sink payloads emitted by the Pipeline when
 * draft attempts and edit operations happen. Shaped to feed
 * RunRecorder.draftAttempt()/editOp() (the desktop bridge adds runId/t/seq
 * and the per-run attempt counter); writing-core stays recorder-agnostic.
 */

/** TBO Ship1 B4 — structured termination cause, orthogonal to `status`.
 *  Optional/additive: archived events without it replay unchanged. */
export type DraftAttemptCauseCategory =
  | "cancelled"
  | "tool-fail"
  | "provider-error"
  | "stage-error";

export interface PipelineDraftAttemptEvent {
  readonly kind: "draft-attempt";
  readonly chapter: number;
  readonly attemptId: string;
  readonly parentAttemptId?: string;
  readonly revision?: string;
  readonly parentRevision?: string;
  readonly agent: "writer" | "reviser" | "user" | "importer";
  readonly stage: "writing" | "revising" | "manual-edit" | "import";
  readonly status: "working" | "committed" | "failed" | "aborted";
  readonly issueIds: readonly string[];
  readonly reason?: string;
  readonly causeCategory?: DraftAttemptCauseCategory;
}

export interface PipelineEditOpEvent {
  readonly kind: "edit-op";
  readonly attemptId: string;
  readonly opId: string;
  readonly state: "applied" | "failed";
  readonly tool:
    | "replace_range"
    | "insert"
    | "delete"
    | "finish_revision"
    | "write_field"
    | "insert_list_item"
    | "delete_list_item";
  readonly issueIds: readonly string[];
  readonly summary: string;
  readonly range?: {
    readonly baselineRevision: string;
    readonly charStart: number;
    readonly charEnd: number;
    readonly lineStart?: number;
    readonly lineEnd?: number;
  };
  readonly oldSnippet?: string;
  readonly newSnippet?: string;
  readonly stats?: { readonly added: number; readonly removed: number };
  readonly error?: { readonly code: string; readonly message: string };
}

export type PipelineDraftEvent = PipelineDraftAttemptEvent | PipelineEditOpEvent;

export type PipelineDraftEventSink = (event: PipelineDraftEvent) => void;
