import type { ReactNode } from "react";

const getToken = async () => null;
const signOut = async () => { window.location.href = "/app/"; };

export function ClerkProvider({ children }: { children?: ReactNode; publishableKey?: string; afterSignOutUrl?: string }) {
  return <>{children}</>;
}

export const useAuth = () => ({ isLoaded: true, isSignedIn: true, getToken });
export const useClerk = () => ({ signOut });

export function UserButton() {
  return (
    <span title="Signed in as the local demo store" role="img" aria-label="Signed in as the local demo store"
      style={{ width: 28, height: 28, borderRadius: "50%", display: "grid", placeItems: "center", background: "var(--d3)", color: "#1c2030", fontWeight: 700, fontSize: 13 }}>
      D
    </span>
  );
}
UserButton.MenuItems = () => null;
UserButton.Link = () => null;
