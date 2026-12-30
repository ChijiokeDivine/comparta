"use client";

// app/(app)/dashboard/_components/DashboardTour.tsx
//
// Subtle, auto-triggered Driver.js tour for the dashboard. Shown once to
// users whose `onboardingTourCompleted` flag is still false.
//
// State handling:
//   - Completing the tour (clicking "Finish" on the final step) POSTs to
//     /api/onboarding/tour, which flips the DB flag to true.
//   - Closing/skipping early never marks it complete. A sessionStorage
//     "snooze" keeps the tour from popping up repeatedly during the same
//     browser session; a new session will offer it again.
//   - If the completion request fails, a localStorage "pending" marker lets
//     the next dashboard visit retry the POST before deciding to show the
//     tour again (so a completed tour doesn't reappear after a network blip).

import { useEffect, useRef } from "react";
import type {
  Alignment,
  DriveStep,
  Driver,
  PopoverDOM,
  Side,
} from "driver.js";

const SNOOZE_KEY = "comparta.onboardingTour.snoozed";
const PENDING_KEY = "comparta.onboardingTour.pending";
const TOUR_DELAY_MS = 600;

type TourStepDefinition = {
  selectors: string[];
  title: string;
  description: string;
  side: Side;
  align: Alignment;
};

function safeSessionGet(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSessionSet(key: string, value: string) {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // Storage unavailable (private mode / blocked) — non-fatal.
  }
}

function safeSessionRemove(key: string) {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // no-op
  }
}

function safeLocalGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeLocalSet(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // no-op
  }
}

function safeLocalRemove(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // no-op
  }
}

async function postTourCompletion(): Promise<boolean> {
  try {
    const res = await fetch("/api/onboarding/tour", {
      method: "POST",
      credentials: "same-origin",
      keepalive: true,
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function persistTourCompletion() {
  safeLocalSet(PENDING_KEY, "1");
  const ok = await postTourCompletion();
  if (ok) safeLocalRemove(PENDING_KEY);
}

function findVisibleElement(selectors: string[]): HTMLElement | null {
  for (const selector of selectors) {
    const nodes = document.querySelectorAll<HTMLElement>(selector);
    for (const node of Array.from(nodes)) {
      const rect = node.getBoundingClientRect();
      const style = window.getComputedStyle(node);
      if (
        rect.width > 0 &&
        rect.height > 0 &&
        style.display !== "none" &&
        style.visibility !== "hidden"
      ) {
        return node;
      }
    }
  }
  return null;
}

function buildTourSteps(): DriveStep[] {
  const isDesktop = window.matchMedia("(min-width: 768px)").matches;

  const definitions: TourStepDefinition[] = [
    {
      selectors: ['[data-tour="balance"]'],
      title: "Welcome to Comparta",
      description:
        "This is your total balance across every bucket, converted to your preferred currency. Let's take a quick look around.",
      side: "bottom",
      align: "start",
    },
    {
      selectors: ['[data-tour="quick-actions"]'],
      title: "Move money in a tap",
      description:
        "Send funds, create invoices or payment links, and add money to your wallet from these quick actions.",
      side: "bottom",
      align: "start",
    },
    {
      selectors: ['[data-tour="financial-summary"]'],
      title: "Your 30-day snapshot",
      description:
        "See money in, money out, and your net cash flow at a glance — along with the chains Comparta supports.",
      side: "bottom",
      align: "start",
    },
    {
      selectors: ['[data-tour="buckets"]'],
      title: "Buckets keep you organised",
      description:
        "Split your balance by purpose — operating, reserve, payroll or savings. Open any bucket to see its details.",
      side: "bottom",
      align: "start",
    },
    {
      selectors: ['[data-tour="cash-flow"]'],
      title: "Spot cash flow trends",
      description:
        "Switch between 3, 6 and 12 months to understand how your money moves over time.",
      side: "top",
      align: "start",
    },
    {
      selectors: ['[data-tour="activity"]'],
      title: "Everything in one timeline",
      description:
        "Payments, invoices, allocation rules and transfers show up here as they happen.",
      side: "top",
      align: "start",
    },
    {
      selectors: [
        isDesktop
          ? '[data-tour="navigation"]'
          : '[data-tour="navigation-mobile"]',
      ],
      title: "You're all set",
      description:
        "Use the menu to reach your wallet, invoices, contacts, insights and settings anytime. That's it — you're ready to go.",
      side: isDesktop ? "right" : "top",
      align: "center",
    },
  ];

  const steps: DriveStep[] = [];
  for (const def of definitions) {
    const element = findVisibleElement(def.selectors);
    if (!element) continue;
    steps.push({
      element,
      popover: {
        title: def.title,
        description: def.description,
        side: def.side,
        align: def.align,
      },
    });
  }
  return steps;
}

function decoratePopover(
  popover: PopoverDOM,
  currentIndex: number,
  totalSteps: number
) {
  let bar = popover.wrapper.querySelector<HTMLElement>(
    ".comparta-tour-progress"
  );
  if (!bar) {
    bar = document.createElement("div");
    bar.className = "comparta-tour-progress";
    bar.setAttribute("aria-hidden", "true");
    popover.wrapper.insertBefore(bar, popover.title);
  }

  bar.replaceChildren();
  for (let i = 0; i < totalSteps; i += 1) {
    const segment = document.createElement("span");
    segment.className = "comparta-tour-progress-segment";
    if (i < currentIndex) segment.dataset.complete = "true";
    if (i === currentIndex) segment.dataset.current = "true";
    bar.appendChild(segment);
  }
}

export default function DashboardTour({ enabled }: { enabled: boolean }) {
  const driverRef = useRef<Driver | null>(null);
  const completedRef = useRef(false);

  useEffect(() => {
    if (!enabled) return;

    completedRef.current = false;
    let cancelled = false;
    let startTimer: number | undefined;

    async function start() {
      // A previous visit may have finished the tour but lost the network
      // response before the DB flag was updated — retry first.
      if (safeLocalGet(PENDING_KEY)) {
        const ok = await postTourCompletion();
        if (ok) {
          safeLocalRemove(PENDING_KEY);
          safeSessionRemove(SNOOZE_KEY);
          return;
        }
      }

      if (cancelled) return;
      if (safeSessionGet(SNOOZE_KEY) === "1") return;

      startTimer = window.setTimeout(async () => {
        if (cancelled) return;

        const { driver } = await import("driver.js");
        if (cancelled) return;

        const steps = buildTourSteps();
        if (steps.length === 0) return;

        const prefersReducedMotion = window.matchMedia(
          "(prefers-reduced-motion: reduce)"
        ).matches;

        const tour = driver({
          steps,
          animate: !prefersReducedMotion,
          duration: 300,
          smoothScroll: !prefersReducedMotion,
          scrollIntoView: { block: "center", inline: "center" },
          overlayColor: "#0B1E3F",
          overlayOpacity: 0.4,
          stagePadding: 8,
          stageRadius: 16,
          popoverOffset: 14,
          allowClose: true,
          allowKeyboardControl: true,
          disableActiveInteraction: true,
          showProgress: true,
          progressText: "Step {{current}} of {{total}}",
          showButtons: ["next", "previous", "close"],
          nextBtnText: "Next",
          prevBtnText: "Back",
          doneBtnText: "Finish",
          closeBtnLabel: "Close tour",
          popoverClass: "comparta-tour-popover",
          skipMissingElement: true,
          onPopoverRender: (popover, opts) => {
            decoratePopover(popover, opts.index ?? 0, steps.length);
          },
          onDoneClick: () => {
            // Only the explicit "Finish" action lands here. Persist
            // completion and tear down the tour.
            completedRef.current = true;
            safeSessionRemove(SNOOZE_KEY);
            void persistTourCompletion();
            driverRef.current?.destroy();
          },
          onDestroyed: () => {
            driverRef.current = null;
            if (!completedRef.current) {
              // Closed, skipped, or dismissed with Escape/overlay before
              // finishing: don't mark complete, just snooze for this session.
              safeSessionSet(SNOOZE_KEY, "1");
            }
          },
        });

        driverRef.current = tour;
        tour.drive();
      }, TOUR_DELAY_MS);
    }

    void start();

    return () => {
      cancelled = true;
      if (startTimer !== undefined) window.clearTimeout(startTimer);
      const active = driverRef.current;
      driverRef.current = null;
      if (active?.isActive()) active.destroy();
    };
  }, [enabled]);

  return null;
}
