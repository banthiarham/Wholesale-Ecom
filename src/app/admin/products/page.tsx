"use client"

import { Suspense } from "react"
import { SkeletonTable } from "@/components/admin/Skeleton"
import { AdminProductsContent } from "./ProductsAdmin"

export default function AdminProductsPage() {
  return (
    <Suspense fallback={<SkeletonTable rows={5} cols={8} />}>
      <AdminProductsContent />
    </Suspense>
  )
}
