-- Track completion of the dashboard onboarding tour (Driver.js).
-- Separate from "onboardingCompleted", which tracks signup profile setup
-- and is already true for credential sign-ups before they reach the dashboard.
ALTER TABLE "users" ADD COLUMN "onboardingTourCompleted" BOOLEAN NOT NULL DEFAULT false;
