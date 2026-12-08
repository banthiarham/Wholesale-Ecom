import { redirect } from "next/navigation"

/** Bulk requests are listed on /bulk-orders now (list on the left, details or a new request on the right). */
export default function MyBulkOrderRequestsPage() {
  redirect("/bulk-orders")
}
