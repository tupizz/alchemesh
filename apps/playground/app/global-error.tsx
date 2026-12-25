"use client";

import "./globals.css";

/** Takes the place of the whole page when it breaks. The one of Next.js has a form, which the policy of this site blocks. */
export default function Broken() {
  return (
    <html lang="en">
      <body>
        <main className="connected">
          <p role="alert">Something went wrong in Alchemesh.</p>
          <button type="button" className="way" onClick={() => location.reload()}>
            Reload
          </button>
        </main>
      </body>
    </html>
  );
}
