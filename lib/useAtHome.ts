import { useCallback } from "react";
import { usePathname, useRouter } from "next/navigation";

/**
 * Open something that lives on the home page (the album sheet, the crate, the
 * Selector) from any page: `fire` makes its request (lib/events `request`,
 * which waits for a listener), and anywhere but home, home comes next.
 */
export function useAtHome(): (fire: () => void) => void {
  const pathname = usePathname();
  const router = useRouter();
  return useCallback(
    (fire) => {
      fire();
      if (pathname !== "/") router.push("/");
    },
    [pathname, router]
  );
}
