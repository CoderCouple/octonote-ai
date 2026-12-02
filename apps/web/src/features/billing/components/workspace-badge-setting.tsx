"use client";

/**
 * Exports made in the app (canvas PNG/SVG, mind maps, animations, the
 * presentation PDF) carry the "Octonote AI" badge unless the workspace that
 * owns the content is on Pro and hid it. Someone outside that workspace (a
 * shared link) can't read its plan, so their exports keep the badge.
 */
import { useEffect, useState } from "react";
import { BadgeSetting } from "@/components/made-with-badge";
import { getBillingClientApi } from "../api";

export function WorkspaceBadgeSetting({ workspaceId }: { workspaceId: string | null | undefined }) {
  const [show, setShow] = useState(true);
  useEffect(() => {
    if (!workspaceId) return;
    let live = true;
    getBillingClientApi(workspaceId)
      .then((summary) => {
        if (live) setShow(summary.showsBadge);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [workspaceId]);
  return <BadgeSetting show={show} />;
}
