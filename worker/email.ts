import type { Env } from "./env";

/**
 * Sends one email through Resend's HTTP API (https://resend.com).
 * Returns true on success. Without RESEND_API_KEY it logs and returns false,
 * so the rest of the app keeps working before email is set up.
 */
export async function sendEmail(
  env: Env,
  msg: { to: string | string[]; subject: string; html: string; text?: string },
): Promise<boolean> {
  if (!env.RESEND_API_KEY) {
    console.warn("RESEND_API_KEY not set; email not sent:", msg.subject);
    return false;
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({
        from: env.EMAIL_FROM,
        to: Array.isArray(msg.to) ? msg.to : [msg.to],
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
      }),
    });
    if (!res.ok) console.error("Resend error", res.status, (await res.text()).slice(0, 300));
    return res.ok;
  } catch (e) {
    console.error("Resend request failed", e);
    return false;
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
