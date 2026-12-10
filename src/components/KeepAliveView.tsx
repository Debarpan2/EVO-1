import { memo, type ReactNode } from "react";

interface FrozenSubtreeProps {
  active: boolean;
  children: ReactNode;
}

/**
 * Isolates hidden keep-alive tab subtrees from React reconciliation.
 * While `active` is false, React skips re-rendering the entire hidden view tree
 * (including heavy sections like ScannerSection, Dashboard charts, or Leaflet).
 * As soon as `active` becomes true, the subtree immediately reconciles with the
 * latest props while preserving all internal state and DOM nodes.
 */
const FrozenSubtree = memo(
  function FrozenSubtree({ children }: FrozenSubtreeProps) {
    return <>{children}</>;
  },
  (_prev, next) => !next.active
);

interface KeepAliveViewProps {
  active: boolean;
  sectionId: string;
  children: ReactNode;
}

export function KeepAliveView({
  active,
  sectionId,
  children,
}: KeepAliveViewProps) {
  return (
    <div
      data-keep-alive-section={sectionId}
      data-keep-alive-active={active ? "true" : "false"}
      className={active ? "block eco-tab-enter" : "hidden"}
      aria-hidden={!active}
    >
      <FrozenSubtree active={active}>{children}</FrozenSubtree>
    </div>
  );
}
