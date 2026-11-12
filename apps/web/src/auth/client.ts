import { createAuthClient } from "better-auth/react";
import { usernameClient } from "better-auth/client/plugins";

const serverUrl = (import.meta.env.VITE_SERVER_URL as string | undefined) || "http://localhost:3000";

export const authClient = createAuthClient({
  baseURL: `${serverUrl}/api/auth`,
  plugins: [usernameClient()],
});
