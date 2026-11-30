import { redirect } from "next/navigation";

/** Gyms is a Settings screen, so its path says so (#893); old links land there. */
export default function GymsRedirect() {
  redirect("/profile/settings/gyms");
}
