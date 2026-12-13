import type { ReactNode } from "react";
import { useMediaQuery } from "@/hooks/useMediaQuery";

/**
 * One address, two experiences.
 *
 * A screen that has a web layout answers with it at 1024px and up, and with its phone page
 * below that. Both are mounted through the same route, so the address, the permission guard
 * and every redirect around it stay exactly as they were — only the screen the reader sees
 * changes with the size of the window.
 */
export default function WebSwitch({ web, phone }: { web: ReactNode; phone: ReactNode }) {
  const isLaptop = useMediaQuery("(min-width: 1024px)");
  return <>{isLaptop ? web : phone}</>;
}
