function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

/** The reference's blue initials mark, used by every co-owner surface. */
export default function CoOwnerAvatar({ name }: { name: string }) {
  return (
    <span
      className="size-9 rounded-full flex items-center justify-center text-11 font-semibold shrink-0"
      style={{ background: "var(--info-bg)", color: "var(--info-fg)" }}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  );
}
