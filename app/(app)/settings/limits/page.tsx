// app/(app)/settings/limits/page.tsx
//
// Account limits: naira bank-transfer deposit (Paj Cash onramp) limits and
// direct per-user identity verification.

"use client";

import { useEffect, useState } from "react";
import PajKycPanel from "@/app/components/PajKycPanel";
import { IS_MAINNET } from "@/lib/config/clientChains";
import { formatNaira } from "@/lib/config/pajChains";
import {
  PAJ_ONRAMP_MAX_PER_ORDER_NGN,
  PAJ_ONRAMP_PAYMENT_WINDOW_MINUTES,
  PAJ_ONRAMP_VERIFY_ABOVE_NGN,
  type PajOnrampLimits,
} from "@/lib/config/pajLimits";
import {
  SettingsPageHeader,
  SettingsSection,
  SettingsStack,
} from "../_components/SettingsUI";

export default function AccountLimitsPage() {
  const [limits, setLimits] = useState<PajOnrampLimits | null>(null);
  const [verified, setVerified] = useState(false);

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
    <div>
      <SettingsPageHeader title="Account limits" />

      {!IS_MAINNET ? (
        <SettingsSection title="Bank transfers">
          <p className="text-sm text-[#7C8CA6]">
            Bank transfers are only available on mainnet.
          </p>
        </SettingsSection>
      ) : (
        <SettingsStack>
          <SettingsSection title="Identity verification">
            <PajKycPanel embedded onVerified={() => setVerified(true)} />
          </SettingsSection>

          <SettingsSection title="Bank-transfer deposits">
            <dl className="max-w-md divide-y divide-[#F2F4F8]">
              <LimitRow
                label={customLimit ? "Limit per deposit (custom)" : "Limit per deposit"}
                value={formatNaira(maxPerOrderNgn)}
              />
              <LimitRow
                label="Verification required above"
                value={formatNaira(verifyAboveNgn)}
              />
              <LimitRow
                label="Payment window"
                value={`${PAJ_ONRAMP_PAYMENT_WINDOW_MINUTES} minutes`}
              />
            </dl>

            {!verified ? (
              <p className="mt-6 text-xs text-[#7C8CA6]">
                Verify your identity to raise your limit.
              </p>
            ) : null}
          </SettingsSection>
        </SettingsStack>
      )}
    </div>
  );
}

function LimitRow({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="flex flex-col gap-1 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:py-4">
      <dt className="min-w-0 text-sm text-[#7C8CA6]">{label}</dt>
      <dd className="shrink-0 text-left text-sm font-medium text-[#0B1E3F] tabular-nums sm:text-right">
        {value}
      </dd>
    </div>
  );
}
