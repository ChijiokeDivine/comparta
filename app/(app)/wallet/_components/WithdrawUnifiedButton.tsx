"use client";

// app/(app)/wallet/_components/WithdrawUnifiedButton.tsx
//
// Tiny client island that opens the Unified Balance withdrawal modal from
// the wallet page, which stays a server component.

import { useState } from "react";
import WithdrawUnifiedModal from "./WithdrawUnifiedModal";

interface Bucket {
  id: string;
  name: string;
  balance: string;
}

export default function WithdrawUnifiedButton({
  buckets,
  confirmed,
}: {
  buckets: Bucket[];
  confirmed: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="btn-3d btn-3d--sm btn-3d--secondary"
        style={
          {
            "--btn-bg": "#ffffff",
            "--btn-bg-hover": "#F7F8FB",
            "--btn-edge": "#D0D5E0",
            "--btn-edge-hover": "#B8BFC9",
            color: "#0B1E3F",
            border: "1px solid #E5E9F2",
          } as React.CSSProperties
        }
      >
        Withdraw Unified Balance
      </button>

      <WithdrawUnifiedModal
        open={open}
        onClose={() => setOpen(false)}
        buckets={buckets}
        confirmed={confirmed}
      />
    </>
  );
}
