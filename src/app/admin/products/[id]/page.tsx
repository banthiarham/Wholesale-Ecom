import { redirect } from "next/navigation"

/** /admin/products/<id> (e.g. the "Details" breadcrumb on the edit page) opens the product's edit page. */
export default function AdminProductPage({ params }: { params: { id: string } }) {
  redirect(`/admin/products/${params.id}/edit`)
}
