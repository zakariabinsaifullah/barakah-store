/** The Firebase web-app config the owner copies from the Firebase console. It is not a secret. */

export interface FirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

const REQUIRED = ['apiKey', 'authDomain', 'projectId', 'appId'] as const;
const KNOWN = [...REQUIRED, 'storageBucket', 'messagingSenderId'] as const;

/**
 * Accepts what people actually paste: clean JSON, or the JavaScript snippet from the console
 * (`const firebaseConfig = { apiKey: "…", … };`). Returns null when a needed value is missing.
 */
export function parseFirebaseConfig(text: string): FirebaseConfig | null {
  const found: Record<string, string> = {};
  for (const key of KNOWN) {
    const m = new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"']+)["']`).exec(text);
    if (m?.[1]) found[key] = m[1].trim();
  }
  if (REQUIRED.some((k) => !found[k])) return null;
  return found as unknown as FirebaseConfig;
}
