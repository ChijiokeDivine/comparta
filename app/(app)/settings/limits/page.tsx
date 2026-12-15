// app/(app)/settings/limits/page.tsx
//
// Account limits: naira bank-transfer deposit (Paj Cash onramp) limits and
// direct per-user identity verification.

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import SettingsSubNav from "../_components/SettingsSubNav";
import PajKycPanel from "@/app/components/PajKycPanel";
import { formatNaira } from "@/lib/config/pajChains";
import {
  PAJ_ONRAMP_MAX_PER_ORDER_NGN,
  PAJ_ONRAMP_PAYMENT_WINDOW_MINUTES,
  PAJ_ONRAMP_VERIFY_ABOVE_NGN,
  type PajOnrampLimits,
} from "@/lib/config/pajLimits";

export default function AccountLimitsPage() {
  const [limits, setLimits] = useState<PajOnrampLimits | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/paj/availability", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.limits) setLimits(data.limits as PajOnrampLimits);
      })
      .catch(() => {
        // Fall back to the standard published limit.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const maxPerOrderNgn = limits?.maxPerOrderNgn ?? PAJ_ONRAMP_MAX_PER_ORDER_NGN;
  const verifyAboveNgn = limits?.verifyAboveNgn ?? PAJ_ONRAMP_VERIFY_ABOVE_NGN;
  const customLimit = limits?.customLimit ?? false;

  return (
    <div className="max-w-lg space-y-6">
      <h1 className="text-xl font-semibold text-[#0B1E3F]">Settings</h1>
      <SettingsSubNav active="limits" />

      <div className="space-y-1">
        <h2 className="text-base font-semibold text-[#0B1E3F]">Account limits</h2>
        <p className="text-xs leading-relaxed text-[#7C8CA6]">
          Limits for adding funds to your Comparta wallet with a Nigerian bank
          transfer, powered by Paj Cash.
        </p>
      </div>

      <PajKycPanel />

      <div className="rounded-2xl border border-[#E5E9F2] bg-white p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-[#0B1E3F]">
              Bank-transfer deposits (NGN → USDC)
            </p>
            <p className="mt-0.5 text-xs text-[#7C8CA6]">
              Paj Cash onramp to your Arc wallet
            </p>
          </div>
          <span className="rounded-full bg-[#F2F4F8] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#7C8CA6]">
            NGN
          </span>
        </div>

        <dl className="space-y-3 text-sm">
          <div className="flex items-start justify-between gap-4">
            <dt className="text-[#3E4A6B]">
              {customLimit ? "Per-deposit limit" : "Standard limit per deposit"}
              {customLimit && (
                <span className="ml-2 rounded-full bg-[#EEF3FF] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#2A5CE6]">
                  Custom
                </span>
              )}
            </dt>
            <dd className="text-right font-semibold text-[#0B1E3F] tabular-nums">
              {formatNaira(maxPerOrderNgn)}
            </dd>
          </div>
          <div className="flex items-start justify-between gap-4">
            <dt className="text-[#3E4A6B]">Identity verification</dt>
            <dd className="text-right font-semibold text-[#0B1E3F]">
              Required above {formatNaira(verifyAboveNgn)}
            </dd>
          </div>
          <div className="flex items-start justify-between gap-4">
            <dt className="text-[#3E4A6B]">Payment window</dt>
            <dd className="text-right font-semibold text-[#0B1E3F]">
              {PAJ_ONRAMP_PAYMENT_WINDOW_MINUTES} minutes per order
            </dd>
          </div>
          <div className="flex items-start justify-between gap-4">
            <dt className="text-[#3E4A6B]">Settlement</dt>
            <dd className="text-right font-semibold text-[#0B1E3F]">
              USDC on Arc
            </dd>
          </div>
        </dl>

        <p className="rounded-xl bg-[#FAF9F6] px-4 py-3 text-[11px] leading-relaxed text-[#3E4A6B]">
          {customLimit
            ? `Your business has a custom Paj Cash limit of ${formatNaira(maxPerOrderNgn)} per deposit.`
            : `Paj Cash's standard limit is ${formatNaira(maxPerOrderNgn)} per deposit. A higher limit must be agreed with Paj Cash.`}{" "}
          Paj Cash may require a verified customer for any bank-transfer deposit.
          The exchange rate and fees are shown before you pay.
        </p>
      </div>

      <p className="text-xs text-[#7C8CA6]">
        Need to send an invoice instead?{" "}
        <Link href="/invoices/new" className="font-semibold text-[#2A5CE6] hover:underline">
          Invoices and payment links
        </Link>{" "}
        don&apos;t require identity verification.
      </p>
    </div>
  );
}
