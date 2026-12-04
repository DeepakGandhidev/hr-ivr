import { setting } from "@pratibha/shared/settings-runtime";
import SignupForm from "./SignupForm";
import { currentTrial, trialAllowance } from "@/lib/pricing";

// The minimum is an admin setting, so the page is rendered per request.
export const dynamic = "force-dynamic";

export default async function SignupPage() {
  // Every signup starts on the free plan; its length is published pricing.
  const freeDays = trialAllowance(await currentTrial()).days;
  return <SignupForm passwordMinLength={setting<number>("security.signup_password_min_length")} freeDays={freeDays} />;
}
