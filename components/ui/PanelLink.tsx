"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";
import { afterClose } from "@/lib/useBackClose";

/**
 * A link out of a panel that closes behind it. Closing gives the panel's
 * history entry back, and that step back calls off any navigation already
 * under way: with a plain link, on a slow line, the panel shut and nothing
 * else happened. So: shut first, then go.
 */
export function PanelLink({ href, onLeave, ...rest }: Omit<ComponentProps<typeof Link>, "href" | "onClick"> & { href: string; onLeave: () => void }) {
  const router = useRouter();
  return (
    <Link
      {...rest}
      href={href}
      onClick={(e) => {
        // A new tab is a new tab, and the panel stays.
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        onLeave();
        afterClose(() => router.push(href));
      }}
    />
  );
}
