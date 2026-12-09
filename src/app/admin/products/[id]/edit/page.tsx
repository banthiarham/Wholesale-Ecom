"use client"

import { Suspense } from "react"
import { SkeletonTable } from "@/components/admin/Skeleton"
import { AdminProductsContent } from "../../ProductsAdmin"

/** A product's own edit page, opened from the Edit button in Admin → Products. */
export default function AdminProductEditPage({ params }: { params: { id: string } }) {
  return (
    <Suspense fallback={<SkeletonTable rows={4} cols={3} />}>
      <AdminProductsContent editId={params.id} />
    </Suspense>
  )
}
