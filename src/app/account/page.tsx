import { redirect } from "next/navigation"

// /account has no page of its own: send people to their profile.
export default function AccountIndexPage() {
  redirect("/account/profile")
}
