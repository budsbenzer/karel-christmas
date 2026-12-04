# Weihnachts-Roboter

A Karel-style programming game in German for school kids: write a small program and steer a robot
through a snowy Christmas world. Built with Vite, TypeScript, Three.js and CodeMirror.

## Development

```sh
npm install
npm run dev      # local dev server
npm test         # language, world and level tests
npm run build    # → dist/index.html, one self-contained file
```

## Playing offline

`dist/index.html` contains everything (code, levels, textures, sounds). Copy it to a USB stick or
the laptop and open it directly in the browser; no internet or server is needed.

URL options: `?level=03-zuckerstangen` opens a level, `?q=niedrig|mittel|hoch` forces a quality
preset, `?debug` exposes the game object in the browser console.

## Hosting on GitHub Pages

The workflow in `.github/workflows/pages.yml` builds, tests and publishes the game on every push
to `master` or `main`. One-time setup:

1. Create a repository on GitHub and push this one to it.
2. In the repository: Settings → Pages → Build and deployment → Source: **GitHub Actions**.
3. Push (or run the workflow by hand under Actions). The game appears at
   `https://<user>.github.io/<repo>/`.

## Levels

Levels are text files in `levels/`; see the existing ones for the format (`# Titel:`, `# Ziel:`,
`# Aufgabe:`, `# Tipp:`, `# Code:`, `# Zeichen:`, map, variants separated by `---`).
