# GDG AASTMT Session Hub

Website for the GDG AASTMT Cairo chapter. Playground and Recap Studio run on two independent routes under the same site.

- `playground/` contains the browser build of GDG Playground (also called Session Arena).
- `recap/` contains the browser build of GDG Recap Studio.
- **GDG Stamp Tracker** is maintained in its own standalone repository (`MazenHERO/gdg-stamp-tracker`) and deployed to its own URL (`https://mazenhero.github.io/gdg-stamp-tracker/`). The hub links directly to it so tracker releases reach users automatically without copying files between repositories.
- **GDG Attendance Tracker** is maintained in its own standalone repository (`MazenHERO/gdg-attendance-tracker`) and linked directly (`https://mazenhero.github.io/gdg-attendance-tracker/`).
- `index.html` and `hub.css` are the shared home page.
- The Playground home page preview uses the chapter's existing demonstration capture.

## Run locally

Serve the repository root over HTTP. For example, run `python -m http.server 4175` and open `http://localhost:4175/`.

GitHub Pages serves the root of the `main` branch directly. The apps use browser-local data. Deployments at a different browser origin use separate storage. To transfer a Playground workspace use **Settings & backups** in both builds.

When bringing in an upstream update, keep the relative navigation back to the hub in each app.
