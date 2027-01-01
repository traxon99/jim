import { SignInForm } from "@/components/sign-in-form";
import { useSession } from "@/lib/auth/session";
import { useRouter } from "expo-router";

/** The session ended but the account's data is still here: sign in without losing any of it. */
export default function SignInAgain() {
  const router = useRouter();
  const { account } = useSession();
  return <SignInForm initialEmail={account?.email} onSignedIn={() => router.back()} />;
}
