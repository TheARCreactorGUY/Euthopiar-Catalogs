# Euthopiar Static Catalog Generator

Generates pre-built, hero-enriched JSON catalog snapshots (`home_<preset>.json`, `progressive_global.json`, `anime.json`, `topten.json`, `manifest.json`) every 6 hours and publishes them to GitHub Pages so Euthopiar clients load Home, Anime, Top 10, and Discovery rails with zero Cloudflare Worker / TMDB API quota usage.

## GitHub Pages Setup (`TheARCreactorGUY/Euthopiar-Catalogs`)

1. **Create the public repository:** Create a new **public** GitHub repository named `Euthopiar-Catalogs` under `TheARCreactorGUY` (`https://github.com/TheARCreactorGUY/Euthopiar-Catalogs`).
2. **Push this generator folder:** Initialize git inside `C:\Euthopiar Media\Catalog-Generator`, commit `scripts/build_catalogs.mjs`, `.github/workflows/update-catalogs.yml`, and `README.md`, and push to `main`:
   ```powershell
   git init -b main
   git add .
   git commit -m "feat: add static TMDB catalog generator workflow"
   git remote add origin https://github.com/TheARCreactorGUY/Euthopiar-Catalogs.git
   git push -u origin main
   ```
3. **Add `TMDB_API_KEY` secret (Recommended):** In GitHub, open **Settings -> Secrets and variables -> Actions -> New repository secret**, name it `TMDB_API_KEY`, and paste your TMDB v3 API key (recommended so scheduled builds use 0 Worker calls). If omitted, the workflow automatically falls back to the Euthopiar vault gateway (~1,200 calls/day total).
4. **Enable GitHub Pages:** Open **Settings -> Pages**, set **Build and deployment -> Source** to **GitHub Actions**.
5. **Trigger or verify the first build:** Pushing to `main` triggers the **Update Static Catalogs** workflow automatically (or open **Actions -> Update Static Catalogs -> Run workflow**). Once deployed, snapshots are live at `https://thearcreactorguy.github.io/Euthopiar-Catalogs/manifest.json` and refresh automatically every 6 hours.
