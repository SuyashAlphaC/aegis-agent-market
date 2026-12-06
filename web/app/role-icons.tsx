/** Line icons for the agent roles, shared by the homepage and the console.
 *  The blue stroke marks the action each role takes. */
export const roleIcons: Record<string, React.ReactNode> = {
  // Buyer: a wallet funding the job.
  buyer: (
    <>
      <path d="M8 15h28v24H8z" />
      <path d="M8 15l22-6v6" />
      <path d="M28 23h12v8H28z" />
      <circle className="accent" cx="33" cy="27" r="1.6" />
    </>
  ),
  // Worker: a report being delivered.
  honest: (
    <>
      <path d="M11 7h18l8 8v26H11z" />
      <path d="M29 7v8h8" />
      <path d="M17 33h14" />
      <path className="accent" d="M24 28V17m-5 5 5-5 5 5" />
    </>
  ),
  // Rogue worker: a report that fails verification.
  rogue: (
    <>
      <path d="M11 7h18l8 8v26H11z" />
      <path d="M29 7v8h8" />
      <path className="accent" d="M18 21l12 12m0-12L18 33" />
    </>
  ),
  // Verifier: inspecting the report and approving it.
  verifier: (
    <>
      <circle cx="21" cy="21" r="12" />
      <path d="M30 30l10 10" />
      <path className="accent" d="M15.5 21l4 4 7-8" />
    </>
  ),
};
/** Icon for an agent: by its ENS label when known, else the fallback role. */
export function iconFor(name: string, fallback = "buyer") {
  const label = name.split(".")[0];
  return label in roleIcons ? label : fallback;
}
export function RoleIcon({ name }: { name: string }) {
  return (
    <span className="role-icon" aria-hidden="true">
      <svg viewBox="0 0 48 48">{roleIcons[name]}</svg>
    </span>
  );
}
