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
      {/* Plain link: /network ships on the Network branch. */}
      <a href="/network" aria-current={path.startsWith("/network") ? "page" : undefined}>
        Network
      </a>
    </>
  );
}
