/**
 * Asks OpenRouter for a key that belongs to the person (https://openrouter.ai/docs/guides/overview/auth/oauth).
 * They sign in inside another window, so the scene never leaves this one.
 */
const SITE = "https://openrouter.ai";
const CHANNEL = "alchemesh:openrouter";

export interface SignIn {
  url: string;
  /** Fails when OpenRouter does not give a key. */
  key: Promise<string>;
  /** Stops waiting. */
  leave: () => void;
}

/** What the other window says when the person comes back to it. */
interface Return {
  code: string;
  state: string;
}

export async function signIn(): Promise<SignIn> {
  const verifier = random();
  const state = random();
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const url = new URL("/auth", SITE);
  url.search = String(
    new URLSearchParams({
      callback_url: `${location.origin}/connected`,
      code_challenge: challenge,
      code_challenge_method: "S256",
      state,
      key_label: "Alchemesh",
      // The person sees both, and can change them.
      limit: "5",
      expiration: "7-days",
    }),
  );
  const channel = new BroadcastChannel(CHANNEL);
  const key = new Promise<Return>((resolve) => {
    channel.onmessage = ({ data }: MessageEvent<Return>) => {
      // Another tab can be waiting too.
      if (data.state !== state) return;
      channel.close();
      resolve(data);
    };
  }).then(({ code }) => exchange(code, verifier));
  return { url: url.href, key, leave: () => channel.close() };
}

/** Opens the window. Returns false when the browser does not allow it, and a link can do it instead. */
export function openWindow(url: string): boolean {
  const opened = window.open("", "openrouter", "popup,width=520,height=760");
  if (!opened) return false;
  opened.opener = null;
  opened.location.href = url;
  return true;
}

/** Runs in the other window. */
export function comeBack(): void {
  const { code, state } = Object.fromEntries(new URLSearchParams(location.search));
  history.replaceState(null, "", location.pathname);
  if (code && state) {
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage({ code, state } satisfies Return);
    channel.close();
  }
  window.close();
}

async function exchange(code: string, code_verifier: string): Promise<string> {
  const response = await fetch(`${SITE}/api/v1/auth/keys`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, code_verifier, code_challenge_method: "S256" }),
  });
  const { key } = (await response.json()) as { key?: string };
  if (!response.ok || !key) throw new Error(`OpenRouter answered ${response.status}.`);
  return key;
}

const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
