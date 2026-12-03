# Frontend and backend share one registrable domain (accepted, not yet carried out)

Staff sign in with an httpOnly session cookie set by the backend. With the frontend on `*.vercel.app` and the backend on `*.azurewebsites.net`, they are different sites, so the cookie is a third-party cookie (`SameSite=None`). Safari, and every iPhone browser since all of them run WebKit, blocks third-party cookies: login succeeds, the cookie is dropped, and every staff page then reports no session. Chrome and Firefox still send it. Teams are unaffected because their identity is a localStorage token.

We will put both apps under one domain we control, `quiz.<domain>` (Vercel) and `api.<domain>` (Azure App Service custom hostname with its managed certificate), which makes the cookie first-party and lets it go back to `SameSite=Lax`. That needs no auth code changes and keeps the cookie out of reach of script.

Rejected:

- **Proxy the backend through the frontend origin** (Next rewrites): REST would work, but Vercel rewrites don't carry WebSockets, so the staff socket would fall back to long-polling through a proxy or fail. That is too fragile for a live night.
- **Bearer token in localStorage for staff**: works on any hosting, but gives up httpOnly (any XSS steals a staff session), and the CSRF model, session guard, socket handshake and every API client would all need to change.

Until the domain exists, staff use Chrome or Firefox (the login page says so when the cookie is dropped). `/remote` on an iPhone stays unusable. When it lands: set DNS and TLS, set `FRONTEND_ORIGIN` and `NEXT_PUBLIC_BACKEND_URL` to the new hosts, switch `sessionCookieOptions` to `sameSite: 'lax'`, and mark this ADR carried out.
