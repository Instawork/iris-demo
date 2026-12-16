import { redirect } from "next/navigation"

import { compassDemo } from "@/lib/demo-mode"

export default function ProcurementLayout({ children }: LayoutProps<"/procurement">) {
  if (compassDemo) redirect("/rates")
  return children
}
