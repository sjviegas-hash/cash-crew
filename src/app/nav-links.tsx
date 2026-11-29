"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export default function NavLinks() {
  const path = usePathname();
  return (
    <>
      <Link href="/" aria-current={path === "/" ? "page" : undefined}>
        Today
      </Link>
    </>
  );
}
