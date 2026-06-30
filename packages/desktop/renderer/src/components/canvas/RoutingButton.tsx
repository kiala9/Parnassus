import { IconGitBranch } from "../icons";

interface Props {
  isRoutingOpen: boolean;
  onToggleRouting: () => void;
}

/**
 * Top-bar trigger for the routing overlay. Pure toggle button — the panel
 * (console routing view) owns all data + the deep-link; App owns the open
 * state and pipeline mutual-exclusion. The `util-btn-routing` class is
 * required: the panel's outside-click guard excludes it so clicking the
 * trigger toggles instead of close-then-reopen.
 */
export function RoutingButton({ isRoutingOpen, onToggleRouting }: Props) {
  return (
    <button
      className={`util-btn util-btn-routing${isRoutingOpen ? " util-btn-active" : ""}`}
      onClick={onToggleRouting}
      title="模型路由"
      aria-label="模型路由"
      type="button"
    >
      <IconGitBranch size={13} />
      <span>路由</span>
    </button>
  );
}
